import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { preview } from './site.mjs'
import { fixtureProvider, until } from './job-provider.mjs'

const out = 'outputs/staged-preview'
await mkdir(out, { recursive: true })
const baseline = process.argv.includes('--baseline')
const scratch = process.env.VOXELUME_BUILD_DIR = await mkdtemp(join(tmpdir(), 'staged-'))
const browser = await chromium.launch({ executablePath: process.env.VOXELUME_BROWSER_EXECUTABLE,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const fixture = await fixtureProvider()
const site = await preview()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const id = crypto.randomUUID()
  const api = site.url + '/api/models'
  assert.ok((await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'create', id, name: 'Sandstone Arch' }) })).ok)
  await page.goto(site.url + '/?model=' + id + '&startWithAI=1')
  await page.locator('#prompt').fill('Build a multi-stage slow arch')
  await page.locator('#send').click()
  const section = n => until(() => fixture.calls[n]?.advance && fixture.calls[n])
  const first = await section(1)
  const start = performance.now()
  const log = message => console.log(Math.round(performance.now() - start), 'ms', message)
  // Next runs in this process. Timestamp the provider adapter's decoded NDJSON
  // batches independently of both the fixture clock and the browser.
  const { enqueue } = ReadableStreamDefaultController.prototype
  mock.method(ReadableStreamDefaultController.prototype, 'enqueue', function (chunk) {
    if (chunk instanceof Uint8Array && chunk[0] === 123 &&
        Buffer.from(chunk.subarray(0, 32)).toString().startsWith('{"size":[13,10,5],"ops":['))
      log('adapter received complete operation')
    return enqueue.call(this, chunk)
  })
  const count = () => page.locator('#count').textContent()
  const show = async (call, expected, name, deadline) => {
    call.advance()
    log(name + ' complete operation sent via SSE')
    if (baseline) {
      await sleep(Math.max(0, start + deadline - performance.now() - 250))
      if (call === first) assert.doesNotMatch(await count(), /Preview/)
    } else {
      await until(async () => (await count()).startsWith(expected + ' blocks'))
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    }
    log('viewer: ' + (await count() || 'empty'))
    if (!baseline && call === first) await page.screenshot({ path: join(out, name + '.png') })
    assert.ok(performance.now() - start < deadline, 'Viewer missed the fixed stream interval')
    await sleep(Math.max(0, start + deadline - performance.now()))
  }
  await show(first, 65, 'base', 4000)
  await show(first, 128, 'pillar', 7000)
  await show(first, 191, 'pair', 10000)
  log('section 1 page 1 DONE')
  first.finish()
  const second = await section(2)
  await until(async () => (await count()).startsWith('191 blocks'))
  log('checked foundation: ' + await count())
  await show(second, 227, 'crown', 14000)
  second.advance()
  second.finish()
  await until(async () => (await (await fetch(api + '/job?id=' + id)).json()).job.status === 'completed')
  log('saved')
} finally {
  mock.restoreAll()
  await browser.close()
  await site.close()
  await fixture.close()
  await rm(scratch, { recursive: true, force: true })
}
