import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { GET, POST } from '../app/api/models/job/route.ts'
import { GET as modelGet, POST as modelPost } from '../app/api/models/route.ts'
import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { lines } from '../src/plan-stream.ts'
import { fixtureProvider, until, summary } from './job-provider.mjs'

const url = 'http://localhost/api/models'
const get = (id, part = '') => modelGet(new Request(`${url}?id=${id}${part}`))
const state = async (id) => (await GET(new Request(`${url}/job?id=${id}`))).json()
const status = (id, expected) => until(async () => {
  const { job } = await state(id)
  if (job && ['completed', 'failed', 'cancelled', 'interrupted', 'replacement'].includes(job.status) && job.status !== expected)
    assert.fail(`Expected ${expected}, got ${job.status}: ${job.message ?? job.replacement?.block}`)
  return job?.status === expected && job
})
async function post(handler, body, code = 200, signal) {
  const res = await handler(new Request(url, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
  const result = await res.json()
  assert.equal(res.status, code, JSON.stringify(result))
  return result
}

test('Durable model jobs exercise the real transport, validation and SQLite save', async t => {
  const dir = process.env.VOXELUME_BUILD_DIR = await mkdtemp(join(tmpdir(), 'voxelume-jobs-'))
  let releaseOutline
  const outlineGate = new Promise(resolve => { releaseOutline = resolve })
  const fixture = await fixtureProvider(call => {
    if (call.text.includes('multi-stage') && call.instruction.startsWith('Plan a Minecraft')) return outlineGate
  })
  t.after(async () => { await fixture.close(); await rm(dir, { recursive: true }) })
  async function model() {
    const id = crypto.randomUUID()
    await post(modelPost, { action: 'create', id, name: 'Fixture' })
    return id
  }
  const begin = (id, text, rev = 1, signal) => post(POST, { action: 'start', id, rev, text, references: [] }, 202, signal)
  const build = async id => get(id).json()
  const called = text => until(() => fixture.calls.find(c => c.text.includes(text)))
  await t.test('detaches, replays the latest snapshot only, and saves one version without a viewer', async () => {
    const id = await model(), controller = new AbortController()
    const starts = await Promise.all([begin(id, 'build an arch', 1, controller.signal), begin(id, 'build an arch')])
    const result = starts.find(start => !start.attached)
    assert.ok(result)
    assert.deepEqual(starts.filter(start => start.attached), [{ id: result.id, attached: true }])
    controller.abort()
    const call = await called('build an arch')
    const stream = async () => {
      const response = await GET(new Request(`${url}/job?id=${id}&stream=1`))
      return lines(response.body, 2 ** 20)
    }
    const reader = await stream()
    const first = JSON.parse((await reader.next()).value)
    const preview = await until(async () => {
      const { job } = await state(id)
      return job.preview && job
    })
    assert.equal(preview.activity.text, summary)
    assert.equal(preview.preview.plan.ops.length, 3)
    await reader.return()
    call.advance()
    const later = await until(async () => {
      const { job } = await state(id)
      return job.preview?.plan.ops.length === 4 && job
    })
    const reconnected = await stream()
    const caughtUp = JSON.parse((await reconnected.next()).value).job
    assert.equal(caughtUp.seq, later.seq)
    assert.ok(caughtUp.seq >= first.job.seq)
    assert.equal(caughtUp.preview.plan.ops.length, 4)
    await reconnected.return()
    call.finish()
    await status(id, 'completed')
    const row = await build(id)
    assert.equal(row.active, result.id)
    assert.equal(row.versions.length, 1)
    assert.deepEqual(row.turns, [{ text: 'build an arch', references: [], reply: summary }])
    assert.equal(fixture.calls.length, 1)
    assert.equal((await decode(await get(result.id, '&part=file').blob())).count > 100, true)
    const thumbnail = await sharp(Buffer.from(await get(result.id, '&part=image').arrayBuffer())).metadata()
    assert.equal(thumbnail.format, 'jpeg')
    assert.equal(thumbnail.width, 320)
  })
  await t.test('explicit cancel closes the provider and never adds a version', async () => {
    const id = await model(), result = await begin(id, 'cancel fixture')
    const call = await called('cancel fixture')
    await until(async () => (await state(id)).job.preview)
    await post(POST, { action: 'discard', id, job: result.id, rev: 1 }, 409)
    await post(POST, { action: 'cancel', id, job: result.id })
    assert.ok((await status(id, 'cancelled')).preview.plan.ops.length)
    await call.closed
    assert.equal((await build(id)).versions.length, 0)
  })
  await t.test('failure and revision conflict preserve the last saved version and turn', async () => {
    const id = await model(), previous = await begin(id, 'seed fixture')
    ;(await called('seed fixture')).finish()
    await status(id, 'completed')
    const outage = await begin(id, 'outage fixture', 2)
    assert.match((await status(id, 'failed')).message, /503/)
    assert.equal((await build(id)).active, previous.id)
    const discard = { action: 'discard', id, rev: 2, job: outage.id }
    await post(POST, { action: 'start', id, rev: 2, text: 'overwrite', references: [] }, 409)
    await post(POST, { ...discard, rev: 1 }, 409)
    await post(POST, { ...discard, job: previous.id }, 409)
    await post(POST, discard)
    assert.equal((await state(id)).job, null)
    assert.equal((await build(id)).active, previous.id)
    await begin(id, 'add a conflicting detail', 2)
    const call = await called('add a conflicting detail')
    await post(modelPost, { action: 'rename', id, rev: 2, name: 'Updated title' })
    call.finish()
    assert.match((await status(id, 'failed')).message, /changed during generation/)
    const row = await build(id)
    assert.equal(row.active, previous.id)
    assert.equal(row.versions.length, 1)
    assert.equal(row.turns.length, 1)
  })
  await t.test('validation failure keeps usable geometry without saving an invalid operation', async () => {
    const id = await model(), result = await begin(id, 'invalid geometry')
    const failed = await status(id, 'failed')
    assert.equal(failed.preview.plan.ops.length, 3)
    assert.equal(failed.text, 'invalid geometry')
    assert.equal((await build(id)).versions.length, 0)
    await post(POST, { action: 'discard', id, rev: 1, job: result.id })
    assert.equal((await state(id)).job, null)
  })
  await t.test('automatic replacement survives a failed save without requesting geometry again', async () => {
    const id = await model(), db = new DatabaseSync(join(dir, 'models.sqlite'))
    const result = await begin(id, 'automatic replacement')
    try {
      db.exec("CREATE TRIGGER fail_save BEFORE INSERT ON versions BEGIN SELECT RAISE(ABORT, 'save unavailable'); END")
      ;(await called('automatic replacement')).finish()
      const failed = await status(id, 'failed')
      assert.match(failed.message, /job storage/)
      assert.equal(failed.preview.plan.ops[0][1], 'sandstone')
      assert.equal((await build(id)).versions.length, 0)
    } finally {
      db.exec('DROP TRIGGER IF EXISTS fail_save')
      db.close()
    }
    const count = fixture.calls.length
    await post(POST, { action: 'retry', id, rev: 1, job: result.id }, 202)
    await status(id, 'completed')
    assert.equal(fixture.calls.length, count)
    assert.equal((await build(id)).versions.length, 1)
  })
  await t.test('persisted replacement accepts only the current choice and does not regenerate', async () => {
    const id = await model(), result = await begin(id, 'replacement fixture')
    const call = await called('replacement fixture')
    call.finish()
    const { replacement } = await status(id, 'replacement')
    assert.equal(replacement.block, 'unlisted_fixture_block')
    assert.equal((await build(id)).versions.length, 0)
    assert.ok((await state(id)).job.preview.plan.ops.length)
    await post(POST, { action: 'replace', id, job: result.id, token: replacement.token, block: 'not_supported' }, 409)
    await post(POST, { action: 'replace', id, job: result.id, token: crypto.randomUUID(), block: 'sandstone' }, 409)
    await post(POST, { action: 'replace', id, job: result.id, token: replacement.token, block: 'sandstone' })
    await status(id, 'completed')
    assert.equal((await build(id)).plan.ops[0][1], 'sandstone')
    assert.equal(fixture.calls.filter(c => c.text.includes('replacement fixture')).length, 1)
  })
  await t.test('a run retains its provider; explicit retry resumes with current settings', async () => {
    const id = await model(), endpoint = fixture.endpoint
    const result = await post(POST, { action: 'start', id, rev: 1, text: 'multi-stage fixture', references: [],
      provider: { key: 'fixture-initial' } }, 202)
    await called('multi-stage fixture')
    process.env.VOXELUME_API_KEY = ''
    process.env.VOXELUME_API_ENDPOINT = process.env.VOXELUME_PRIVATE_ENDPOINT = endpoint + '/next'
    releaseOutline()
    try {
      const failed = await status(id, 'failed')
      assert.ok(failed.preview?.plan.ops.length, 'Missing accepted foundation after provider failure')
      const original = fixture.calls.filter(c => c.text.includes('multi-stage'))
      assert.equal(original.length, 3)
      assert.ok(original.every(c => c.path === '/v1/chat/completions' && c.auth === 'Bearer fixture-initial'))
      const retry = { action: 'retry', id, rev: 1, job: result.id }
      await post(POST, retry, 503)
      assert.equal((await state(id)).job.id, result.id)
      await post(POST, { ...retry, provider: { key: 'fixture-retry' } }, 202)
      await status(id, 'completed')
      assert.equal(fixture.calls.filter(c => c.instruction.includes('ONLY section 1')).length, 1)
      assert.equal(fixture.calls.filter(c => c.instruction.includes('ONLY section 2')).length, 2)
      assert.equal(fixture.calls.at(-1).path, '/v1/next/chat/completions')
      assert.equal(fixture.calls.at(-1).auth, 'Bearer fixture-retry')
      assert.equal((await build(id)).turns.length, 1)
      assert.doesNotMatch(JSON.stringify(await state(id)), /fixture-(initial|retry)/)
      const db = new DatabaseSync(join(dir, 'models.sqlite'))
      try { assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM model_jobs WHERE model=?').get(id)), /fixture-(initial|retry)/) }
      finally { db.close() }
    } finally {
      process.env.VOXELUME_API_KEY = 'fixture-only'
      process.env.VOXELUME_API_ENDPOINT = process.env.VOXELUME_PRIVATE_ENDPOINT = endpoint
    }
  })
  await t.test('expired worker is actionable, and only explicit retry starts another job', async () => {
    const id = await model(), result = await begin(id, 'lost worker fixture')
    await called('lost worker fixture')
    const db = new DatabaseSync(join(dir, 'models.sqlite'))
    try { db.prepare('UPDATE model_jobs SET lease=0 WHERE model=?').run(id) } finally { db.close() }
    assert.match((await status(id, 'interrupted')).message, /Retry/)
    assert.equal(fixture.calls.filter(c => c.text.includes('lost worker fixture')).length, 1)
    const retry = await post(POST, { action: 'retry', id, rev: 1, job: result.id }, 202)
    assert.notEqual(retry.id, result.id)
    const call = await until(() => fixture.calls.filter(c => c.text.includes('lost worker fixture'))[1])
    call.finish()
    assert.equal((await status(id, 'completed')).id, retry.id)
  })
  await t.test('shares only the derived plan on explicit submission and retry', async () => {
    const id = crypto.randomUUID(), version = crypto.randomUUID()
    const size = [13, 10, 5], ops = [['fill', 'stone', 0, 0, 0, 12, 0, 4]]
    const bytes = Buffer.from(await (await compile({ size, ops })).file.arrayBuffer())
    const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#abc' } }).jpeg().toBuffer()
    const count = fixture.calls.length
    await post(modelPost, { action: 'import', id, version, name: 'Import',
      file: bytes.toString('base64'), image: image.toString('base64') })
    assert.equal((await build(id)).active, version)
    assert.equal((await get(id, `&version=${version}`).json()).plan, null)
    assert.equal((await state(id)).job, null)
    assert.equal(fixture.calls.length, count)

    const text = 'refine the imported fixture'
    const initial = await begin(id, text, 2)
    const first = await called(text)
    await post(POST, { action: 'cancel', id, job: initial.id })
    await status(id, 'cancelled')
    await first.closed
    assert.equal(fixture.calls.length, count + 1)

    const retry = await post(POST, { action: 'retry', id, rev: 2, job: initial.id }, 202)
    const second = await until(() => fixture.calls[count + 1])
    for (const call of [first, second]) {
      const [context] = call.text.split('\n')
      const plan = JSON.parse(context.slice('Current plan: '.length))
      assert.deepEqual(plan.size, size)
      assert.deepEqual(plan.ops, Array.from({ length: 5 }, (_, z) => ['fill', 'stone', 0, 0, z, 12, 0, z]))
      assert.ok(call.text.endsWith(text))
      assert.ok(!call.text.includes(bytes.toString('base64')))
    }
    second.finish()
    assert.equal((await status(id, 'completed')).id, retry.id)
    assert.equal(fixture.calls.length, count + 2)
    assert.deepEqual(Buffer.from(await get(version, '&part=file').arrayBuffer()), bytes)
  })
  await t.test('an unsupported import stays view-only without contacting the provider', async () => {
    const id = crypto.randomUUID(), version = crypto.randomUUID()
    const file = await readFile(new URL('../public/Sakura%20Cottage.schem', import.meta.url))
    const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#abc' } }).jpeg().toBuffer()
    const count = fixture.calls.length
    await post(modelPost, { action: 'import', id, version, name: 'View only',
      file: file.toString('base64'), image: image.toString('base64') })
    await begin(id, 'attempt to refine a view-only import', 2)
    assert.match((await status(id, 'failed')).message, /supporting block/)
    assert.equal((await build(id)).active, version)
    assert.equal(fixture.calls.length, count)
  })
})
