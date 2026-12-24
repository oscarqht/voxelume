import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { preview } from './site.mjs'
import { fixtureProvider } from './job-provider.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'voxelume-provider-browser-'))
process.env.VOXELUME_BUILD_DIR = scratch
const output = process.env.VOXELUME_QA_DIR
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const fixture = await fixtureProvider()
process.env.VOXELUME_API_KEY = ''
process.env.VOXELUME_API_ENDPOINT = fixture.endpoint + '/server'
const site = await preview()
try {
  if (output) await mkdir(output, { recursive: true })
  const viewport = { width: 1280, height: 900 }
  const context = await browser.newContext({ viewport, colorScheme: 'dark',
    recordVideo: output ? { dir: scratch, size: viewport } : undefined })
  const page = await context.newPage()
  page.setDefaultTimeout(12_000)
  const errors = [], direct = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (new URL(request.url()).origin === new URL(fixture.endpoint).origin) direct.push(request.url())
  })
  const model = crypto.randomUUID()
  const created = await page.request.post(site.url + '/api/models', { data: { action: 'create', id: model, name: 'Sandstone Arch' } })
  assert.equal(created.status(), 200)
  const url = `${site.url}/?model=${model}&startWithAI=1`
  const settings = page.locator('#provider-settings summary')
  const key = page.getByLabel('API key', { exact: true })
  const endpoint = page.getByLabel(/OpenAI-compatible endpoint/)
  const save = page.getByRole('button', { name: 'Save settings' })
  const send = page.locator('#send')
  const status = text => page.locator('#provider-status').getByText(text).waitFor()
  const hold = () => output ? page.waitForTimeout(1000) : undefined
  const shot = name => output ? page.screenshot({ path: join(output, `${name}.png`) }) : undefined
  await page.goto(url)
  await status(/Add an API key/)
  assert.ok(await send.isDisabled())
  await shot('missing-key')
  await hold()
  await settings.click()
  assert.equal(await key.getAttribute('type'), 'password')
  await endpoint.fill(fixture.endpoint)
  await save.click()
  await status(/key for this custom endpoint/)
  assert.ok(await send.isDisabled())
  await shot('settings')
  await hold()
  await key.fill('browser-fixture-first')
  await save.click()
  await status('Ready to generate.')
  await settings.click()
  await page.locator('#send:enabled').waitFor()
  await shot('ready')
  await hold()
  await page.reload()
  await page.locator('#ai-toggle').click()
  await status('Ready to generate.')
  await settings.click()
  assert.equal(await key.inputValue(), 'browser-fixture-first')
  assert.equal(await endpoint.inputValue(), fixture.endpoint)
  await hold()
  await page.getByRole('button', { name: 'Clear key', exact: true }).click()
  await status(/key for this custom endpoint/)
  assert.equal(await key.inputValue(), '')
  assert.equal(await endpoint.inputValue(), fixture.endpoint)
  assert.ok(await send.isDisabled())
  await hold()
  await page.getByRole('button', { name: 'Clear endpoint', exact: true }).click()
  await status(/Add an API key in AI provider settings/)
  assert.equal(await endpoint.inputValue(), '')
  assert.equal(await page.evaluate(() => localStorage.getItem('voxelume.ai-provider')), null)
  await hold()
  const video = page.video()
  // Finish the recording here so it focuses on saving, reloading and clearing.
  if (video) {
    await page.close()
    await video.saveAs(join(output, 'settings-flow.webm'))
  }
  const buildPage = video ? await context.newPage() : page
  if (video) {
    buildPage.on('pageerror', error => errors.push(error.message))
    buildPage.on('request', request => {
      if (new URL(request.url()).origin === new URL(fixture.endpoint).origin) direct.push(request.url())
    })
    await buildPage.goto(url)
  }
  const scope = buildPage.locator('#provider-settings')
  if (video) await scope.locator('summary').click()
  await scope.getByLabel('API key', { exact: true }).fill('browser-fixture-first')
  await scope.getByLabel(/OpenAI-compatible endpoint/).fill(fixture.endpoint)
  await scope.getByRole('button', { name: 'Save settings' }).click()
  await buildPage.locator('#prompt').fill('Build a multi-stage sandstone arch with copper')
  await buildPage.locator('#send').click()
  await buildPage.locator('#job-retry').waitFor()
  assert.deepEqual(fixture.calls.map(c => c.auth), Array(3).fill('Bearer browser-fixture-first'))
  await scope.getByRole('button', { name: 'Clear key', exact: true }).click()
  await buildPage.locator('#provider-status').getByText(/key for this custom endpoint/).waitFor()
  assert.ok(await buildPage.locator('#job-retry').isDisabled())
  await scope.getByLabel('API key', { exact: true }).fill('browser-fixture-retry')
  await scope.getByRole('button', { name: 'Save settings' }).click()
  await buildPage.locator('#job-retry').click()
  await buildPage.locator('#save-note').getByText(/Saved to shared library/).waitFor()
  assert.equal(fixture.calls.at(-1).auth, 'Bearer browser-fixture-retry')
  assert.deepEqual(direct, [])
  assert.deepEqual(errors, [])
  await context.close()
  console.log('PASS: masked settings; missing/custom-key gating; save, reload and clear; same-origin background generation and retry with a changed key.')
} finally {
  await browser.close()
  await site.close()
  await fixture.close()
  await rm(scratch, { recursive: true })
}
