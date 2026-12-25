import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { listen, preview } from './site.mjs'
import { mkdtemp, rm, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const storage = await mkdtemp(join(tmpdir(), 'model-browser-'))
process.env.VOXELUME_BUILD_DIR = storage
const calls = []
const provider = createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = Buffer.concat(chunks).toString()
  const { messages } = JSON.parse(body)
  calls.push({ body, messages })
  const plan =
    calls.length === 1
      ? {
          size: [11, 13, 11],
          ops: [
            ['fill', 'stone_bricks', 0, 0, 0, 10, 0, 10],
            ['shell', 'spruce_planks', 2, 1, 2, 8, 8, 8],
            ['fill', 'dark_oak_planks', 1, 9, 1, 9, 9, 9],
            ['fill', 'glass', 3, 10, 3, 7, 11, 7],
            ['fill', 'sea_lantern', 5, 10, 5, 5, 11, 5],
            ['fill', 'copper_block', 2, 12, 2, 8, 12, 8],
          ],
          summary: 'Built the lantern tower.',
        }
      : {
          size: [23, 17, 19],
          ops: [['fill', 'sea_lantern', 1, 1, 16, 21, 1, 16]],
          summary: 'Added a row of sea lanterns along the path.',
        }
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(plan) } }],
  }))
})
const endpoint = await listen(provider)
process.env.VOXELUME_API_ENDPOINT = process.env.VOXELUME_PRIVATE_ENDPOINT = endpoint
process.env.VOXELUME_API_KEY = 'fixture-only'
const site = await preview(),
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const viewport = { width: 1360, height: 960 },
  out = process.env.MODEL_BROWSER_OUTPUT ?? 'outputs/models/'
await mkdir(out, { recursive: true })
const page = await browser.newPage({ viewport, recordVideo: { dir: storage, size: viewport } })
const video = page.video()
const recordingStart = performance.now()
page.setDefaultTimeout(10000)
page.on('dialog', async (d) => {
  console.error(d.message())
  await d.dismiss()
})
page.on('pageerror', (e) => console.error(e.message))
page.on('response', (r) => {
  if (r.status() >= 400) console.error(r.status(), new URL(r.url()).pathname)
})
const click = (name) => page.getByRole('button', { name, exact: true }).last().click()
const shot = async (name) => {
  await page.waitForTimeout(480)
  await page.screenshot({ path: out + name + '.png' })
  console.log(name)
}
const ready = async (target = page) => {
  await target.waitForSelector('.ml-tools button', { state: 'attached' })
  if (!(await target.isVisible('#ai'))) await target.locator('#ai-toggle').click()
  await target.waitForSelector('.ml-tools button')
}
const saved = () =>
  page.waitForFunction(() => document.querySelector('#save-note')?.innerText.includes('Saved to shared'))
try {
  console.log('Isolated production browser test; AI responses simulated')
  await page.goto(site.url)
  await page.waitForSelector('.ml-empty')
  assert.match(await page.innerText('.models-home h1'), /Voxelume \/ Shared library/)
  assert.equal(await page.getByText(/Open viewer/).count(), 0)
  await shot('empty')
  await click('+ Project')
  await page.fill('dialog.model-dialog input', 'Harbor district')
  await click('Save')
  await page.getByText('Harbor district', { exact: false }).first().waitFor()
  await click('+ New Model')
  await page.fill('dialog.model-dialog input', 'Lantern tower')
  await shot('create')
  await click('Start with AI')
  await ready()
  assert.equal(await page.isVisible('#file'), false)
  assert.equal(await page.isDisabled('#export-model'), true)
  assert.equal(await page.locator('#help').count(), 0)
  await page.fill('#prompt', 'Build a lantern tower with a copper roof.')
  await page.waitForSelector('#send:enabled')
  assert.equal(await page.locator('#import-sharing').count(), 0)
  assert.equal(await page.getByText(/Each request sends all chat images/).count(), 0)
  await shot('generate-panel')
  await page.click('#send')
  await saved()
  assert.equal(calls.length, 1)
  assert.doesNotMatch(calls[0].body, /Current plan:/)
  await shot('generated')
  await page.click('#export-model')
  assert.ok(await page.locator('#export-panel legend').filter({ hasText: 'Quick downloads' }).isVisible())
  assert.ok(await page.isVisible('#download-schem'))
  await shot('export')
  await page.keyboard.press('Escape')
  await page.click('#saved-builds')
  const card = page.locator('.ml-card').first()
  await card.locator('img').hover()
  assert.equal(await card.locator('img').evaluate(el => getComputedStyle(el).objectFit), 'cover')
  for (const [colorScheme, border] of [['dark', 'rgb(105, 237, 191)'], ['light', 'rgb(0, 108, 85)']]) {
    await page.emulateMedia({ colorScheme })
    await page.waitForFunction(expected => getComputedStyle(document.querySelector('.ml-card')).borderColor === expected, border)
  }
  await page.emulateMedia({ colorScheme: null })
  await shot('hover')
  await page.click('.ml-card .ml-row button')
  await click('Move to Project')
  await page.selectOption('dialog.model-dialog select', { label: 'Harbor district' })
  assert.equal(await page.locator('.model-dialog select').evaluate(el => getComputedStyle(el).paddingRight), '36px')
  await shot('move')
  await click('Move here')
  await page.waitForSelector('.ml-card small:text("Harbor district")')
  const clipStart = (performance.now() - recordingStart) / 1000
  await page.setInputFiles('.models-home input[type=file]', 'outputs/Cottage.schem')
  await page.getByText(/Submitting or retrying an AI request shares the derived plan/).waitFor()
  await shot('import')
  await click('Import Model')
  await ready()
  await page.fill('#prompt', 'Light the front path with sea lanterns.')
  await page.setInputFiles('#references', [out + 'generated.png', 'outputs/studio.mp4'])
  await page.waitForSelector('#attachments video')
  await page.waitForSelector('#send:enabled')
  assert.equal(await page.locator('#share-plan').count(), 0)
  assert.equal(await page.getByText(/Each request sends all chat images/).count(), 0)
  await shot('refine-panel')
  assert.equal(calls.length, 1)
  await page.click('#send')
  await saved()
  await shot('refinement-saved')
  const clipEnd = (performance.now() - recordingStart) / 1000
  console.log(`Refinement recording: ${clipStart.toFixed(2)}–${clipEnd.toFixed(2)} seconds`)
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.equal(calls.length, 2)
  const parts = calls[1].messages.at(-1).content
  assert.match(parts[0].text, /^Current plan: .*"size":\[23,17,19\].*"grass_block"/)
  assert.deepEqual(parts.map(part => part.type), ['text', 'image_url', 'video_url'])
  assert.ok(!calls[1].body.includes((await readFile('outputs/Cottage.schem')).toString('base64')))
  const url = page.url()
  await page.reload()
  await ready()
  await page.waitForSelector('#history video')
  await page.waitForSelector('#history img')
  await shot('restored')
  const other = await browser.newPage({ viewport })
  await other.goto(url)
  await ready(other)
  await other.waitForSelector('#history video')
  assert.equal(await other.locator('#history p').count(), 2)
  await other.close()
  console.log('Second session restored image/video turn')
  await click('Cottage ▾')
  await shot('switcher')
  await click('Lantern tower')
  await ready()
  await page.getByText('Lantern tower ▾').waitFor()
  assert.equal(await page.locator('#history video').count(), 0)
  await shot('isolated')
  await click('Lantern tower ▾')
  await click('Cottage')
  await ready()
  await page.getByText('Cottage ▾').waitFor()
  await click('Versions')
  await page.waitForSelector('.ml-version')
  await shot('versions')
  await click('Preview')
  await ready()
  await page.waitForSelector('.ml-tools .primary')
  assert.equal(calls.length, 2)
  assert.ok(await page.isDisabled('#send'))
  await shot('preview')
  await click('Versions')
  await click('Restore')
  await shot('restore')
  await click('Restore version')
  await page.waitForURL(url)
  await ready()
  await page.waitForSelector('#history video')
  await click('Clear conversation')
  await shot('clear')
  await Promise.all([page.waitForEvent('domcontentloaded'), click('Clear conversation')])
  await ready()
  assert.equal(await page.locator('#history p').count(), 0)
  await page.click('#saved-builds')
  await page.waitForSelector('.ml-card img')
  await shot('home')
  await page.fill('.models-home input[type=search]', 'tower')
  await shot('search')
  assert.equal(await page.locator('.ml-card').count(), 1)
  await page.fill('.models-home input[type=search]', '')
  await page.click('.ml-folder button:text("Harbor district")')
  await shot('project')
  await click('← All Projects')
  await page.click('.ml-folder button:text("•••")')
  await click('Delete Project')
  await shot('delete-project')
  await click('Delete Project')
  await page.waitForSelector('.ml-folder button:text("Harbor district")', { state: 'detached' })
  await page.click('.ml-card .ml-row button')
  await click('Delete Model')
  await shot('delete-model')
  await click('Delete Model')
  await page.waitForFunction(() => document.querySelectorAll('.ml-card').length === 1)
  console.log(
    'PASS: organization, direct AI creation/refinement, session persistence, switching, preview, restore, clearing, search and deletion',
  )
} catch (e) {
  console.error(
    e.message.slice(0, 450),
    await page.locator('#feedback,#save-note,.model-dialog').allTextContents(),
  )
  process.exitCode = 1
} finally {
  await page.close()
  await video.saveAs(out + 'workflow.webm')
  await browser.close()
  await site.close()
  await provider[Symbol.asyncDispose]()
  await rm(storage, { recursive: true })
}
