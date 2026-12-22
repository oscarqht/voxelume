import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { preview, listen } from './site.mjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import assert from 'node:assert/strict'

const size = [9, 9, 9]
const first = ['fill', 'stone_bricks', 0, 0, 0, 8, 0, 8]
let block = 'oak_planks'
let release = () => {}
// Mocked provider: streams one operation, then waits until the test releases it.
const provider = createServer(async (req, res) => {
  for await (const _ of req) {}
  const content = JSON.stringify({ size, ops: [first, ['fill', block, 1, 1, 1, 7, 6, 7]], summary: 'Built.' })
  const delta = text => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`
  const split = content.indexOf('],[') + 1
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.write(delta(content.slice(0, split)))
  await new Promise(resolve => { release = resolve })
  res.end(delta(content.slice(split)) + 'data: [DONE]\n\n')
})
const endpoint = (await listen(provider)) + '/v1'
process.env.VOXELUME_PRIVATE_ENDPOINT = endpoint
process.env.VOXELUME_API_ENDPOINT = endpoint
process.env.VOXELUME_API_KEY = 'test-only'
const storage = await mkdtemp(join(tmpdir(), 'voxelume-rotate-'))
process.env.VOXELUME_BUILD_DIR = storage
const site = await preview()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
page.setDefaultTimeout(20000)
const failures = []
const gizmo = () => page.locator('#gizmo button').first().getAttribute('style')
// Checks both the toggle state and whether the camera is really turning.
async function expect(label, on) {
  const pressed = await page.getAttribute('#spin', 'aria-pressed')
  const before = await gizmo()
  await page.waitForTimeout(600)
  const moving = before !== (await gizmo())
  const ok = pressed === String(on) && moving === on
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: expected ${on ? 'on' : 'off'}, pressed=${pressed}, moving=${moving}`)
  if (!ok) failures.push(label)
}
const setSpin = async on => {
  if ((await page.getAttribute('#spin', 'aria-pressed')) !== String(on)) await page.click('#spin')
}
const named = name => page.waitForFunction(n => document.querySelector('#name').textContent === n, name)
const saved = count => page.waitForFunction(n => document.querySelectorAll('#history p').length === n, count)
async function newModel() {
  const id = crypto.randomUUID()
  const created = await page.request.post(site.url + '/api/models', { data: { action: 'create', id, name: 'Rotate' } })
  assert.equal(created.status(), 200)
  await page.goto(site.url + '/?model=' + id)
  await page.waitForSelector('.ml-tools button')
}
async function send(prompt) {
  await page.fill('#prompt', prompt)
  await page.click('#send')
}
try {
  for (const on of [true, false]) {
    const state = on ? 'auto rotate on' : 'auto rotate off'
    await newModel()
    await setSpin(on)
    block = 'oak_planks'
    await send('A small test tower')
    await named('Live preview')
    await expect(`new build, live preview, ${state}`, on)
    release()
    await saved(2)
    await expect(`new build, finished, ${state}`, on)
    // Re-arm so a failure above cannot hide or cause a refinement result.
    await setSpin(on)
    block = 'bricks'
    await send('Use bricks')
    await named('Live preview')
    await expect(`refinement, live preview, ${state}`, on)
    release()
    await saved(4)
    await expect(`refinement, finished, ${state}`, on)
  }

  // A saved model, held back so rotation can be switched on before it loads.
  await newModel()
  await send('A small test tower')
  await named('Live preview')
  release()
  await saved(2)
  let open
  const held = new Promise(resolve => { open = resolve })
  await page.route(/\/api\/models\?.*file/, async route => { await held; await route.continue() })
  await page.reload()
  await page.waitForSelector('#spin:visible')
  await setSpin(true)
  open()
  await page.waitForSelector('#export-model:enabled')
  await expect('opening a saved model stops rotation', false)
  await page.unroute(/\/api\/models\?.*file/)

  await page.goto(site.url + '/?viewer')
  await page.waitForSelector('#export-model:enabled')
  await setSpin(true)
  await page.locator('input[type=file][accept*=".schem"]').first().setInputFiles('outputs/Cottage.schem')
  await named('Cottage.schem')
  await expect('opening a file stops rotation', false)

  console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nAll auto rotate checks passed')
  process.exitCode = failures.length ? 1 : 0
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  release()
  await browser.close()
  await site.close()
  provider.closeAllConnections()
  provider.close()
  await rm(storage, { recursive: true, force: true })
}
