import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { GET, POST } from '../app/api/models/job/route.ts'
import { GET as modelGet, POST as modelPost } from '../app/api/models/route.ts'
import { delayedAnd, serverAnd } from './redstone-logic.mjs'
import { switchboard } from '../src/designs.ts'
import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { lines } from '../src/plan-stream.ts'
import { minecraft } from '../app/api/models/minecraft.ts'
import { CircuitError } from '../src/circuit.ts'
import { fixtureProvider, until, summary } from './job-provider.mjs'

const url = 'http://localhost/api/models'
const get = (id, part = '') => modelGet(new Request(`${url}?id=${id}${part}`))
const state = async (id) => (await GET(new Request(`${url}/job?id=${id}`))).json()
const status = (id, expected, timeout) => until(async () => {
  const { job } = await state(id)
  if (job && ['completed', 'failed', 'cancelled', 'interrupted', 'replacement'].includes(job.status) && job.status !== expected)
    assert.fail(`Expected ${expected}, got ${job.status}: ${job.message ?? job.replacement?.block}`)
  return job?.status === expected && job
}, timeout)
async function post(handler, body, code = 200, signal) {
  const res = await handler(new Request(url, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
  const result = await res.json()
  assert.equal(res.status, code, JSON.stringify(result))
  return result
}

test('Durable model jobs exercise the real transport, validation and SQLite save', async t => {
  const verify = minecraft.verify
  const server = t.mock.method(minecraft, 'verify', async () => 'Fixture server')
  const dir = process.env.VOXELUME_BUILD_DIR = await mkdtemp(join(tmpdir(), 'voxelume-jobs-'))
  let releaseOutline
  const outlineGate = new Promise(resolve => { releaseOutline = resolve })
  let circuitReply
  const fixture = await fixtureProvider(call => {
    if (circuitReply) return circuitReply(call)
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
    assert.equal(preview.activity.dimensions, '13 × 10 × 5')
    assert.equal(preview.activity.material, 'cut sandstone')
    assert.equal(preview.activity.operations, 3)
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
    assert.equal(caughtUp.activity.operations, 4)
    assert.equal(caughtUp.activity.material, 'cut sandstone')
    await reconnected.return()
    call.finish()
    await status(id, 'completed')
    const row = await build(id)
    assert.equal(row.active, result.id)
    assert.equal(row.versions.length, 1)
    assert.equal(server.mock.callCount(), 0, 'ordinary architecture must not start Minecraft')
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
  await t.test('staged SSE rolls back either page, reconnects mid-page and saves only checked geometry', async () => {
    const id = await model(), offset = fixture.calls.length
    await begin(id, 'multi-stage slow arch')
    const request = index => until(() => fixture.calls[offset + index]?.advance && fixture.calls[offset + index])
    const frame = n => until(async () => {
      const { job } = await state(id)
      return (job.preview?.plan.ops.length ?? 0) === n && job
    })
    const bad = await request(1)
    assert.equal((await state(id)).job.preview, null)
    bad.advance()
    await frame(1)
    bad.finish(true)
    const first = await request(2)
    assert.equal((await state(id)).job.preview, null)
    first.advance()
    first.advance()
    first.advance()
    first.finish()
    const rejected = await request(3)
    const foundation = (await frame(3)).preview.plan.ops
    rejected.advance()
    await frame(4)
    rejected.finish(true)
    const second = await request(4)
    assert.deepEqual((await state(id)).job.preview.plan.ops, foundation)
    second.advance()
    second.advance()
    const latest = await frame(5)
    const response = await GET(new Request(`${url}/job?id=${id}&stream=1`))
    const reader = lines(response.body, 2 ** 20)
    assert.deepEqual(JSON.parse((await reader.next()).value).job.preview, latest.preview)
    await reader.return()
    assert.equal((await build(id)).versions.length, 0)
    second.finish()
    const saved = await status(id, 'completed')
    assert.deepEqual((await build(id)).plan.ops, latest.preview.plan.ops)
    const expected = await decode((await compile(latest.preview.plan)).file)
    const actual = await decode(await get(saved.id, '&part=file').blob())
    assert.equal(actual.count, 228)
    assert.deepEqual(actual.ids, expected.ids)
    assert.deepEqual(actual.palette, expected.palette)
  })
  await t.test('oversized arch streams new visible blocks beyond both 2048 and the bounded window', async () => {
    const id = await model(), offset = fixture.calls.length
    const job = await begin(id, 'multi-stage slow arch oversized arch')
    const call = await until(() => fixture.calls[offset + 1]?.advance && fixture.calls[offset + 1])
    call.bulk(9000)
    const before = await until(async () => (await state(id)).job.preview)
    assert.deepEqual(before.originalSize, [256, 256, 256])
    assert.equal(before.plan.ops.length, 8192)
    call.advance()
    call.advance()
    const after = await until(async () => {
      const { preview } = (await state(id)).job
      return preview.plan.ops.at(-1)[1] === 'cut_sandstone' && preview
    })
    assert.equal(after.plan.ops.length, 8192)
    const visible = async preview => (await decode((await compile(preview.plan)).file)).count
    assert.ok(await visible(after) > await visible(before))
    await post(POST, { action: 'cancel', id, job: job.id })
    await status(id, 'cancelled')
    assert.equal((await build(id)).versions.length, 0)
  })
  await t.test('mock AI: repair a custom vault and warehouse, preserve both on failed refinements', async () => {
    for (const [text, key, block, result] of [
      ['Custom 3×3 seamless piston door', 'vaultOrigin', ['fill','obsidian',4,5,9,4,5,9], /3 lanes walked/],
      ['Custom automatic item sorting warehouse', 'sorterOrigin', ['fill','air',6,4,4,6,4,4], /stock conserved/],
    ]) {
      const id = await model(), size = [15,8,15]
      const bay = { size, [key]: [0,0,0], ops: [['fill','stone',14,0,0,14,0,0]] }
      circuitReply = call => call.text.includes('Validation failures') ? bay : { ...bay, ops: [...bay.ops,block] }
      try {
        await begin(id,text)
        const saved = await status(id,'completed')
        assert.match(saved.message, result)
        assert.match(saved.message, /1 repair/)
        circuitReply = () => ({size, ops:[block]})
        await begin(id,'Change the wall',2)
        assert.match((await status(id,'failed')).message, /No progress/)
        if (key === 'sorterOrigin') assert.match(fixture.calls.at(-1).text, /Filter key/)
        assert.equal((await state(id)).active,saved.id)
        assert.equal((await build(id)).versions.length,1)
      } finally { circuitReply = undefined }
    }
  })

  await t.test('mock AI: repair an obstructed elevator and protect the working ride on a failed edit', async () => {
    const id = await model(), size = [21, 16, 17]
    const blocked = ['fill','obsidian',9,9,10,9,9,10]
    const bay = { size, elevatorOrigin: [0,0,0], ops: [['fill','stone',20,0,0,20,0,0]] }
    circuitReply = call => call.text.includes('Validation failures') ? bay : { ...bay, ops: [...bay.ops,blocked] }
    try {
      await begin(id, 'Custom three-floor passenger elevator with automatic doors')
      const saved = await status(id, 'completed')
      assert.match(saved.message, /Circuit passed.*6 Walk rides.*1 repair/)
      assert.match(fixture.calls.at(-1).text, /Lift blocked by obsidian/)
      circuitReply = () => ({ size, ops: [blocked] })
      await begin(id, 'Update the lobby', 2)
      assert.match((await status(id, 'failed')).message, /No progress.*Lift blocked/)
      assert.equal((await state(id)).active, saved.id)
      assert.equal((await build(id)).versions.length, 1)
    } finally { circuitReply = undefined }
  })

  if (process.env.VOXELUME_LIVE_MINECRAFT === '1') await t.test('real GameTest failure reaches provider; only corrected bytes become a version', async () => {
    const id = await model(), start = fixture.calls.length
    server.mock.mockImplementation(verify)
    circuitReply = call => call.text.includes('Validation failures') ? serverAnd() : delayedAnd()
    try {
      await begin(id, 'Custom two levers AND gate with repeater and redstone lamp, 4 ticks')
      const saved = await status(id, 'completed', 190000)
      assert.match(saved.message, /Minecraft Java 26.1.*16 checks.*1 repair/)
      assert.equal(fixture.calls.length - start, 2)
      assert.match(fixture.calls.at(-1).text, /Minecraft Java 26.1 circuit:.*expected redstone_lamp.*dust/)
      assert.equal((await build(id)).versions.length, 1)
      assert.equal((await state(id)).active, saved.id)
    } finally {
      circuitReply = undefined
      server.mock.mockImplementation(async () => 'Fixture server')
    }
  })

  await t.test('server rejection requires revalidation; infrastructure failure keeps the saved revision without an AI retry', async () => {
    const id = await model(), good = switchboard(false)
    const start = server.mock.callCount()
    server.mock.mockImplementationOnce(async () => { throw new CircuitError('Minecraft Java circuit: no power (4, 1, 2)') })
    circuitReply = () => good
    try {
      await begin(id, 'Custom lever redstone lamp delay 2 ticks')
      const saved = await status(id, 'completed')
      assert.match(saved.message, /Fixture server.*1 repair/)
      assert.match(fixture.calls.at(-1).text, /Minecraft Java circuit: no power/)
      assert.equal(server.mock.callCount() - start, 2)
      const calls = fixture.calls.length
      circuitReply = () => ({size:good.size,ops:[['fill','granite',0,0,0,8,0,4]]})
      server.mock.mockImplementationOnce(async () => { throw Error('Minecraft circuit test unavailable') })
      await begin(id, 'Use granite for the base', 2)
      const failed = await status(id, 'failed')
      assert.match(failed.message, /test unavailable/)
      assert.equal(fixture.calls.length, calls+1)
      assert.equal((await state(id)).active, saved.id)
      assert.equal((await build(id)).versions.length, 1)
      await post(POST, {action:'retry',id,rev:2,job:failed.id},202)
      await status(id, 'completed')
      assert.equal(fixture.calls.length, calls+1)
      assert.equal((await build(id)).versions.length, 2)
    } finally { circuitReply = undefined }
  })

  await t.test('mock AI: diagnose, repair, reject regression, cancel and continue without publishing bad versions', async () => {
    const id = await model(), good = switchboard(false), broken = structuredClone(good)
    broken.ops.push(['fill', 'air', 2,1,2, 2,1,2])
    const start = fixture.calls.length
    circuitReply = call => call.text.includes('Validation failures') ? good : broken
    try {
      await begin(id, 'Custom lever and redstone lamp, delay 2 ticks')
      const saved = await status(id, 'completed')
      assert.match(saved.message, /Circuit passed.*1 repairs?/)
      assert.equal(fixture.calls.length - start, 2)
      const diagnosis = fixture.calls.at(-1).text.split('Validation failures in order: ')[1].split('\n')[0]
      assert.match(diagnosis, /Disconnected.*Dust/)
      console.log('Mock AI rejected:',diagnosis,'→',saved.message)
      const edit = { size: good.size, ops: [broken.ops.at(-1)] }
      circuitReply = () => edit
      await begin(id, 'Change the base to granite', 2)
      const stopped = await status(id, 'failed')
      assert.match(stopped.message, /after 2 automatic repairs.*No progress/)
      assert.equal((await state(id)).active, saved.id)
      assert.equal((await build(id)).versions.length, 1)
      console.log(stopped.message, 'Active version unchanged.')
      let release
      circuitReply = () => new Promise(resolve => { release = resolve })
      const pending = await post(POST,{action:'retry',id,rev:2,job:stopped.id},202)
      await until(() => !!release)
      await post(POST,{action:'cancel',id,job:pending.id})
      release(edit)
      await status(id, 'cancelled')
      assert.equal((await state(id)).active,saved.id)
      assert.equal((await build(id)).versions.length, 1)
      circuitReply = () => ({size:good.size,ops:[['fill','granite',0,0,0,8,0,4]]})
      await post(POST,{action:'retry',id,rev:2,job:pending.id},202)
      const resumed = await status(id,'completed')
      assert.match(resumed.message,/Circuit passed/)
      assert.equal((await build(id)).versions.length, 2)
      console.log('Cancelled: 1 accepted version. Continued:',resumed.message,'→ 2 accepted versions.')
    } finally { circuitReply = undefined }
  })
})
