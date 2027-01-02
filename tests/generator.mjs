import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { preview, listen } from './site.mjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'

const size = [23, 17, 19]
const ops = [
  ['fill', 'grass_block', 0, 0, 0, 22, 0, 18],
  ['fill', 'stone_bricks', 1, 1, 1, 21, 1, 17],
  ['fill', 'oak_planks', 2, 1, 2, 20, 1, 16],
  ['shell', 'smooth_quartz', 3, 2, 3, 19, 8, 15],
  ['fill', 'air', 4, 2, 4, 18, 7, 14],
  ['fill', 'air', 10, 2, 15, 12, 5, 15],
  ['fill', 'bookshelf', 4, 2, 4, 9, 5, 4],
  ['fill', 'sea_lantern', 9, 8, 8, 13, 8, 10],
]
for (const x of [3, 19]) ops.push(['fill', 'glass', x, 3, 5, x, 6, 13])
for (const z of [3, 15]) {
  for (const x of [5, 14]) ops.push(['fill', 'glass', x, 3, z, x + 3, 6, z])
  for (const x of [3, 9, 13, 19]) ops.push(['fill', 'spruce_log', x, 2, z, x, 8, z])
}
for (let i = 0; i < 8; i++) {
  for (const z of [1 + i, 17 - i]) ops.push(['fill', 'dark_prismarine', 1, 8 + i, z, 21, 8 + i, z])
  if (i < 6)
    for (const x of [3, 19]) ops.push(['fill', 'oak_planks', x, 9 + i, 3 + i, x, 9 + i, 15 - i])
}
ops.push(['fill', 'spruce_log', 1, 16, 9, 21, 16, 9])
const initial = {
  size,
  ops,
  summary: 'Built a timber-framed cottage with a teal roof and reading nook.',
}
const patch = {
  size,
  ops: ops
    .filter((o) => o[1] === 'dark_prismarine')
    .map((o) => ['fill', 'red_concrete', ...o.slice(2)])
    .concat([['fill', 'bricks', 16, 9, 11, 17, 16, 12]]),
  summary: 'Changed the roof to red and added a brick chimney.',
}
// Real separate origin: no OPTIONS handling or CORS headers.
const requests = []
let response = initial
let status = 200
let missing = ''
let mode = 'json'
const provider = createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  assert.equal(req.method, 'POST')
  assert.equal(req.url, '/v1/chat/completions')
  assert.equal(req.headers.cookie, undefined)
  assert.equal(req.headers.origin, undefined)
  requests.push({ body: JSON.parse(raw), auth: req.headers.authorization })
  if (missing && (missing !== 'plain' || requests.at(-1).body.model === 'gpt-6.3-astra')) {
    res.writeHead(404)
    return res.end(JSON.stringify({ error: { code: missing === 'route' ? 'route_not_found' : 'model_not_found', message: 'test-only' } }))
  }
  const content = JSON.stringify(response)
  if (mode === 'pause') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(': connected\n\n')
    await new Promise(resolve => res.once('close', resolve))
  }
  if (res.destroyed) return
  if (mode === 'reject' && requests.at(-1).body.stream) {
    res.writeHead(400)
    return res.end(JSON.stringify({ error: { param: 'stream', message: 'Streaming unsupported' } }))
  }
  if (mode === 'interrupted') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    return res.end('data: {"error":{"message":"test-only"}}\n\ndata: [DONE]\n\n')
  }
  if (mode === 'stream' || mode === 'truncate') {
    const truncate = mode === 'truncate'
    assert.equal(requests.at(-1).body.stream, true)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const delta = text => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`
    if (response === initial) {
      let offset = 0
      for (const n of [1, 3, 6, 22, 30, 38, 46]) {
        const end = content.indexOf(JSON.stringify(ops[n - 1]), offset) + JSON.stringify(ops[n - 1]).length
        res.write(delta(content.slice(offset, end)))
        offset = end
        await new Promise(resolve => setTimeout(resolve, n === 1 ? 2400 : 900))
      }
      console.log('Provider completing initial response')
      return res.end(delta(content.slice(offset)) + 'data: [DONE]\n\n')
    }
    const split = content.indexOf('],[') + 1
    res.write(delta(content.slice(0, split)))
    await new Promise(resolve => setTimeout(resolve, 1850))
    if (truncate) return res.end()
    return res.end(delta(content.slice(split)) + 'data: [DONE]\n\n')
  }
  res.statusCode = status
  if (status === 302) res.setHeader('Location', '/redirect')
  await new Promise((resolve) => setTimeout(resolve, record ? 1600 : 400))
  res.end(JSON.stringify({ choices: [{ message: { content } }] }))
})
const endpoint = (await listen(provider)) + '/v1'
process.env.VOXELUME_PRIVATE_ENDPOINT = endpoint
process.env.VOXELUME_API_ENDPOINT = endpoint
process.env.VOXELUME_API_KEY = 'test-only'
process.env.VOXELUME_CUSTOM_MODEL = 'ignored-override'
const storage = await mkdtemp(join(tmpdir(), 'voxelume-generator-'))
process.env.VOXELUME_BUILD_DIR = storage
const site = await preview()
const viewport = { width: 1440, height: 960 }
const record = process.env.RECORD === '1'
const launcher = process.env.ALPHA_BRO_BROWSER_LAUNCHER
let browser, run, page
try {
  const context = { viewport, recordVideo: record ? { dir: 'node_modules/.capture', size: viewport } : undefined }
  if (launcher) {
    const { launchBrowser } = await import(launcher)
    // One scoped context for the app and the short WebM fixture below.
    context.recordVideo ??= { dir: storage, size: { width: 400, height: 320 } }
    run = await launchBrowser(chromium, { mode: 'full', webgl: true, context })
    page = await run.context.newPage()
  } else {
    browser = await chromium.launch({ channel: 'chrome' })
    page = await browser.newPage(context)
  }
  page.setDefaultTimeout(12000)
  const pause = (ms) => page.waitForTimeout(record ? ms : 50)
  const shot = (name) => page.screenshot({ path: `outputs/ai-${name}.png` })
  let catalogCalls = 0
  await page.route('**/models', (route) => {
    if (route.request().url() === site.url + "/api/models") return route.continue()
    catalogCalls++
    return route.abort()
  })
  const posts = []
  page.on('request', (req) => {
    if (req.method() === 'POST') posts.push(req)
  })
  async function ready() {
    const tools = page.locator('.ml-tools button').first()
    await tools.waitFor({ state: 'attached' })
    if (!await tools.isVisible()) await page.click('#ai-toggle')
    await tools.waitFor()
  }
  async function newModel() {
    const id = crypto.randomUUID()
    const created = await page.request.post(site.url + '/api/models', {data:{action:'create',id,name:'Test Model'}})
    assert.equal(created.status(), 200)
    await page.goto(site.url + '/?model=' + id)
    await ready()
  }
  await page.goto(site.url + '/?viewer')
  await page.waitForSelector('#export-model:enabled')
  const image = async () => ({
    name: 'cottage.png',
    mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 180, y: 148, width: 790, height: 640 } }),
  })
  const first = await image()
  await page.click('#views > button')
  await page.click('#angles button:nth-child(2)')
  await pause(800)
  const second = await image()
  await newModel()
  assert.equal(await page.locator('#endpoint, #api-key, #provider, #model, #effort').count(), 0)
  await page.evaluate(() => {
    localStorage.setItem('voxelume.provider', JSON.stringify({ endpoint: 'https://old.example', key: 'old' }))
  })
  await page.reload()
  await ready()
  assert.equal(await page.evaluate(() => localStorage.getItem('voxelume.provider')), null)
  await page.fill('#prompt', 'Piston door with a lever')
  await page.click('#send')
  await page.waitForSelector('#circuit button')
  await page.click('#circuit button')
  await page.waitForFunction(() => /[1-9]\/\d+ active/.test(document.querySelector('#circuit').innerText))
  await newModel()
  await page.fill('#prompt', '   ')
  await page.click('#send')
  assert.match(await page.innerText('#feedback'), /Describe a structure/)
  assert.equal(posts.filter(post => post.url().endsWith('/api/generate')).length, 0)
  await page.fill('#prompt', '')
  const mp4 = { name: 'studio.mp4', mimeType: 'video/mp4', buffer: await readFile('outputs/studio.mp4') }
  const choose = async (files) => {
    const picker = page.waitForEvent('filechooser')
    await page.click('#attach')
    await (await picker).setFiles(files)
    await page.waitForSelector('#send:enabled')
  }
  await choose({ ...mp4, buffer: Buffer.from('invalid') })
  await page.getByText(/Cannot play this video/).waitFor()
  await shot('video-invalid')
  await pause(900)
  await choose(mp4)
  await page.locator('#attachments video').evaluate(video => video.play())
  await pause(1400)
  await shot('video-preview')
  await page.click('#attachments button')
  assert.equal(await page.locator('#attachments video').count(), 0)
  await pause(600)
  await choose(mp4)
  await pause(900)
  await page.click('#send')
  await page.waitForSelector('#history video')
  const original = requests.at(-1).body.messages.at(-1).content
  assert.deepEqual(original.map(part => part.type), ['text', 'video_url'])
  assert.ok(original[1].video_url.url === 'data:video/mp4;base64,' + mp4.buffer.toString('base64'))
  // Use a short browser recording as a WebM fixture without an external encoder.
  const fixturePage = run ? await run.context.newPage() : await browser.newPage({ recordVideo: { dir: storage } })
  await fixturePage.setViewportSize({ width: 400, height: 320 })
  await fixturePage.setContent(`<img width="400" src="data:image/png;base64,${first.buffer.toString('base64')}">`)
  await fixturePage.waitForTimeout(500)
  await fixturePage.close()
  const webm = await readFile(await fixturePage.video().path())
  await page.bringToFront()
  await choose([first, { name: 'view.webm', mimeType: 'video/webm', buffer: webm }])
  await page.locator('#attachments video').evaluate(video => video.play())
  await page.fill('#prompt', 'Add the chimney from these references.')
  await pause(1200)
  await shot('video-mixed')
  response = patch
  await page.click('#send')
  await page.waitForSelector('#history p:nth-child(4)')
  const refined = requests.at(-1).body
  assert.equal(refined.model, 'gpt-6.3-astra')
  assert.equal(refined.reasoning_effort, 'high')
  assert.deepEqual(refined.messages[1].content, original)
  const mixed = refined.messages.at(-1).content
  assert.deepEqual(mixed.map(part => part.type), ['text', 'image_url', 'video_url'])
  assert.ok(mixed[2].video_url.url === 'data:video/webm;base64,' + webm.toString('base64'))
  console.log('Original MP4 and WebM byte equality, video-only generation, mixed refinement, removal and invalid video OK')
  await pause(900)
  await newModel()
  requests.length = 0
  response = initial
  if (process.env.TEST_LONG_WAIT) {
    mode = 'pause'
    await page.fill('#prompt', 'Build a cottage')
    await page.click('#send')
    await page.getByText(/No new output for .*Provider limits: 30 min total, 10 min idle/).waitFor({ timeout: 20000 })
    await page.getByText(/Last server signal [0-5]s ago.*No new output for/).waitFor({ timeout: 5000 })
    await shot('waiting')
    await page.click('#cancel')
    await page.waitForSelector('#build-progress', { state: 'hidden' })
    assert.equal(await page.inputValue('#prompt'), 'Build a cottage')
    mode = 'json'
    requests.length = 0
    console.log('Delayed provider: 15-second quiet notice and cancellation with draft retained OK')
  }
  await page.fill('#prompt', 'A little cottage')
  await page.click('#send')
  await page.waitForSelector('#schem')
  assert.deepEqual(requests.at(-1).body.messages.at(-1).content, [{ type: 'text', text: 'A little cottage' }])
  await newModel()
  assert.equal(await page.isVisible('#download-schem'), false)
  missing = 'plain'
  await page.setInputFiles('#references', first)
  await page.click('#send')
  await page.waitForSelector('#schem')
  assert.equal(requests.length, 3)
  assert.equal(requests[1].body.model, 'gpt-6.3-astra')
  assert.equal(requests[2].body.model, 'openai::gpt-6.3-astra')
  assert.equal(requests[2].body.messages.at(-1).content[1].type, 'image_url')
  assert.deepEqual(requests[2].body.messages, requests[1].body.messages)
  await newModel()
  missing = ''
  requests.length = 0
  console.log('Empty input blocked, text-only and image-only generation with Astra alias recovery OK')
  const prompt = page.locator('#prompt')
  const thumbnails = page.locator('#attachments img')
  await prompt.fill('Simplify this cottage.')
  const paste = async (count, size = 1, type = 'image/png') => {
    await prompt.evaluate((input, { count, size, type }) => {
      const data = new DataTransfer()
      for (let i = 0; i < count; i++) data.items.add(new File([new Uint8Array(size)], 'ref', { type }))
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true }))
    }, { count, size, type })
    await page.waitForSelector('#prompt:enabled')
  }
  await paste(11)
  assert.match(await page.innerText('#feedback'), /10 references/)
  await paste(1, 8 * 1024 * 1024 + 1)
  assert.match(await page.innerText('#feedback'), /8 MiB/)
  await paste(1, 1, 'image/gif')
  assert.match(await page.innerText('#feedback'), /PNG, JPEG or WebP/)
  assert.equal(await thumbnails.count(), 0)

  await page.context().grantPermissions(['clipboard-write'], { origin: site.url })
  await page.evaluate(async png => {
    const blob = await (await fetch('data:image/png;base64,' + png)).blob()
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
  }, first.buffer.toString('base64'))
  await prompt.press('ControlOrMeta+v')
  await thumbnails.first().waitFor()
  assert.equal(await thumbnails.count(), 1)
  // Simulate an encoded image that fits alone but exceeds the budget with the first.
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toDataURL
    HTMLCanvasElement.prototype.toDataURL = function () {
      HTMLCanvasElement.prototype.toDataURL = original
      return 'x'.repeat(22 * 1024 * 1024)
    }
  })
  await page.keyboard.press('ControlOrMeta+v')
  await page.getByText(/Request too large/).waitFor()
  assert.equal(await thumbnails.count(), 1)
  await page.click('#attachments button')
  assert.equal(await thumbnails.count(), 0)
  await prompt.press('ControlOrMeta+v')
  await thumbnails.first().waitFor()
  const pasted = await thumbnails.getAttribute('src')
  assert.equal(await prompt.inputValue(), 'Simplify this cottage.')
  await page.evaluate(() => navigator.clipboard.writeText(' Use a teal roof and a reading nook.'))
  await page.keyboard.press('ControlOrMeta+v')
  assert.equal(await prompt.inputValue(), 'Simplify this cottage. Use a teal roof and a reading nook.')
  assert.equal(requests.length, 0)
  await page.setInputFiles('#references', [second, first])
  await page.click('#attachments button:last-child')
  assert.equal(await thumbnails.count(), 2)
  mode = 'stream'
  await shot('references')
  await pause(1300)
  await page.click('#send')
  await page.getByText(/Latest: grass block/).waitFor({ timeout: 5000 })
  await page.locator('#elapsed').getByText('0:01').waitFor({ timeout: 5000 })
  assert.match(await page.innerText('#build-detail'), /23 × 17 × 19 blocks · 1 operation/)
  assert.equal(await page.isVisible('#schem'), false)
  const previewCount = page.locator('#count').filter({ hasText: 'Preview' })
  await previewCount.waitFor()
  console.log('Early:', await previewCount.textContent())
  const foundation = await image()
  await shot('progress')
  await page.getByText(/22 operations/).waitFor()
  await page.waitForTimeout(350)
  assert.notDeepEqual((await image()).buffer, foundation.buffer)
  console.log('Intermediate:', await previewCount.textContent())
  assert.equal(await page.isVisible('#schem'), false)
  await shot('intermediate')
  await page.waitForSelector('#schem')
  await pause(1400)
  await shot('initial')
  const instruction = requests[0].body.messages[0]
  assert.equal(instruction.role, 'system')
  assert.match(instruction.content, /Build the subject itself/)
  assert.match(instruction.content, /Match the requested dimensions/)
  assert.equal(requests[0].auth, 'Bearer test-only')
  assert.equal(requests[0].body.model, 'gpt-6.3-astra')
  assert.equal(requests[0].body.messages[1].content.length, 3)
  assert.equal(requests[0].body.reasoning_effort, 'high')
  assert.equal(requests[0].body.messages[1].content[1].image_url.url, pasted)
  response = patch
  await page
    .locator('#prompt')
    .pressSequentially('Make the roof red and add a brick chimney.', { delay: record ? 40 : 0 })
  await pause(450)
  await page.click('#send')
  await page.getByText('Drafting changes', { exact: true }).waitFor({ timeout: 5000 })
  await previewCount.waitFor()
  await page.waitForSelector('#history p:nth-child(4)')
  await page.waitForSelector('#build-progress', { state: 'hidden' })
  assert.equal(await page.isVisible('#build-progress'), false)
  mode = 'json'
  await pause(1300)
  await shot('refined')
  assert.equal(requests[1].body.model, 'gpt-6.3-astra')
  assert.equal(requests[1].body.reasoning_effort, 'high')
  const messages = requests[1].body.messages
  assert.deepEqual(messages[0], instruction)
  assert.deepEqual(messages[1], requests[0].body.messages[1])
  console.log('Clipboard image and text, attachment limits, removal, initial and follow-up references OK')
  assert.match(messages.at(-1).content[0].text, /dark_prismarine/)
  // Substitute only the OS dialog; use a real browser file handle and read it back after close.
  const downloads = []
  page.on('download', (item) => downloads.push(item))
  await page.evaluate(() => {
    window.showSaveFilePicker = async () => { throw new DOMException('Cancelled', 'AbortError') }
  })
  await page.click('#schem')
  assert.equal(await page.isVisible('#schem-status'), false)
  await page.evaluate(() => {
    window.showSaveFilePicker = async ({ suggestedName }) => {
      const root = await navigator.storage.getDirectory()
      return root.getFileHandle(suggestedName, { create: true })
    }
  })
  await page.click('#schem')
  await page.getByText('Saved Voxelume.schem', { exact: true }).waitFor()
  const saved = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const handle = await root.getFileHandle('Voxelume.schem')
    return Array.from(new Uint8Array(await (await handle.getFile()).arrayBuffer()))
  })
  assert.equal(downloads.length, 0)

  await page.evaluate(() => {
    window.showSaveFilePicker = async () => ({
      createWritable: async () => { throw new DOMException('Denied', 'NotAllowedError') },
    })
  })
  await page.click('#schem')
  await page.getByText(/Could not save directly/).waitFor()
  const download = async () => {
    const [item] = await Promise.all([page.waitForEvent('download'), page.click('#schem')])
    assert.equal(item.suggestedFilename(), 'Voxelume.schem')
    assert.deepEqual(await readFile(await item.path()), Buffer.from(saved))
    return item
  }
  await download()
  await page.evaluate(() => { delete window.showSaveFilePicker })
  await (await download()).saveAs('outputs/Cottage.schem')
  assert.equal(downloads.length, 2)
  const bytes = await readFile('outputs/Cottage.schem')
  const sample = await decode(new Blob([bytes]))
  const expected = await decode((await compile(patch, initial)).file)
  assert.deepEqual(sample, expected)
  console.log('Decoded streamed export equals direct compilation of initial + patch')
  const downloadSchematic = async () => {
    await page.click('#export-model')
    await page.click('#download-schem')
  }
  await page.click('#ai-close')
  // Substitute only the native dialog; use a real browser filesystem writer.
  await page.evaluate(() => {
    window.showSaveFilePicker = async ({ suggestedName }) =>
      (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true })
  })
  await downloadSchematic()
  await page.getByText('Saved Voxelume.schem', { exact: true }).waitFor()
  const headerSaved = await page.evaluate(async () => {
    const file = await (await navigator.storage.getDirectory()).getFileHandle('Voxelume.schem')
    return Array.from(new Uint8Array(await (await file.getFile()).arrayBuffer()))
  })
  assert.deepEqual(Buffer.from(headerSaved), bytes)
  // Simulate a writer that accepts 100% of the bytes but never finishes closing.
  await page.clock.install()
  await page.evaluate(() => {
    window.accepted = 0
    window.showSaveFilePicker = async () => ({
      createWritable: async () => new WritableStream({
        write(chunk) { window.accepted += chunk.byteLength },
        close() { window.closing = true; return new Promise(() => {}) },
      }),
    })
  })
  await downloadSchematic()
  await page.waitForFunction(() => window.closing)
  assert.equal(await page.evaluate(() => window.accepted), bytes.length)
  await page.clock.fastForward(30001)
  await page.getByText(/Could not save directly/).waitFor()
  const fallback = page.waitForEvent('download')
  await downloadSchematic()
  const completed = await fallback
  assert.equal(completed.suggestedFilename(), 'Voxelume.schem')
  assert.equal(await completed.failure(), null)
  assert.deepEqual(await readFile(await completed.path()), bytes)
  await page.click('#ai-toggle')
  console.log('Export dialog direct save and fallback match panel download byte for byte')
  assert.deepEqual([sample.width, sample.height, sample.length], size)
  assert.deepEqual(sample.pasteOffset, [-11, 0, -19])
  assert.equal(sample.count, Number((await page.innerText('#count')).replace(/\D/g, '')))
  console.log(
    'Mock vision, two references, text refinement, download and round trip OK:',
    size,
    sample.count,
    'blocks',
  )
  await pause(850)
  const previous = await page.getAttribute('#schem', 'href')
  const versions = async () => (await page.request.get(site.url + '/api/models')).json()
  const savedBeforeErrors = await versions()
  response = {}
  await page.fill('#prompt', 'Add skylights.')
  await page.click('#send')
  await page.waitForSelector('#send:visible')
  await shot('error')
  assert.match(await page.innerText('#feedback'), /Invalid/)
  assert.equal(await page.getAttribute('#schem', 'href'), previous)
  mode = 'stream'
  response = { size, ops: [['fill', 'air', 0, 8, 0, 22, 16, 18], ops[0]] }
  const committed = await page.textContent('#count')
  await page.click('#send')
  await previewCount.waitFor()
  await page.click('#cancel')
  await page.waitForSelector('#build-progress', { state: 'hidden' })
  assert.equal(await page.textContent('#count'), committed)
  assert.equal(await page.getAttribute('#schem', 'href'), previous)
  assert.match(await page.innerText('#feedback'), /Cancelled/)
  mode = 'truncate'
  await page.click('#send')
  await previewCount.waitFor()
  await page.waitForSelector('#build-progress', { state: 'hidden' })
  assert.match(await page.innerText('#feedback'), /before completion/)
  assert.equal(await page.textContent('#count'), committed)
  assert.equal(await page.getAttribute('#schem', 'href'), previous)
  assert.deepEqual(await versions(), savedBeforeErrors)
  console.log('Invalid, cancelled and truncated refinements left history unchanged')
  console.log('Cancelled and truncated visible refinements restored committed count and export')
  mode = 'reject'
  response = { size, ops: [['fill', 'skylight_glass', 6, 13, 13, 8, 13, 13]], summary: 'Added a skylight.' }
  await page.setInputFiles('#references', first)
  await page.click('#send')
  const replacement = page.getByLabel('Replacement block')
  await replacement.waitFor()
  assert.match(await page.innerText('#build-detail'), /skylight_glass/)
  assert.equal(await page.getAttribute('#schem', 'href'), previous)
  const beforeReplace = requests.length
  await replacement.selectOption('glass')
  await page.getByRole('button', { name: 'Replace and continue' }).click()
  await page.waitForSelector('#history p:nth-child(6)')
  assert.equal(requests.length, beforeReplace)
  console.log('Local material replacement without regeneration OK')
  assert.equal(requests.at(-2).body.stream, true)
  assert.equal(requests.at(-1).body.stream, false)
  mode = 'json'
  console.log('Live draft updates, elapsed time, refinement, stream cancellation and JSON fallback OK')
  assert.equal(requests.at(-1).body.messages.length, 6)
  assert.equal(requests.at(-1).body.messages.at(-1).content.length, 2)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.click('#ai-toggle')
  assert.ok(await page.isVisible('header #export-model'))
  assert.ok(await page.locator('header').evaluate(h => h.scrollWidth <= h.clientWidth))
  await shot('mobile')
  assert.equal(await page.locator('aside').evaluate((a) => a.scrollWidth <= a.clientWidth), true)
  assert.equal(catalogCalls, 0)
  assert.equal(await page.evaluate(() => localStorage.getItem('voxelume.provider')), null)
  assert.ok(posts.length > 0)
  for (const post of posts) {
    if (post.url() === site.url + '/api/models') {
      assert.equal(post.headers().authorization, undefined)
      assert.deepEqual(Object.keys(post.postDataJSON()).sort(),
        ['action', 'id', 'image', 'parent', 'plan', 'rev', 'turn', 'version'])
      continue
    }
    assert.equal(post.url(), site.url + '/api/generate')
    assert.deepEqual(Object.keys(post.postDataJSON()), ['messages'])
    assert.equal(post.headers().authorization, undefined)
  }
  assert.ok(requests.every(request => request.auth === 'Bearer test-only'))
  const submit = (extra = {}) => page.request.post(site.url + '/api/generate', {
    data: { messages: requests[0].body.messages, ...extra },
  })
  const count = requests.length
  assert.equal((await submit({ endpoint: endpoint + '/other' })).status(), 400)
  assert.equal((await submit({ key: 'override' })).status(), 400)
  process.env.VOXELUME_API_KEY = ''
  assert.equal((await submit()).status(), 503)
  process.env.VOXELUME_API_KEY = 'test-only'
process.env.VOXELUME_CUSTOM_MODEL = 'ignored-override'
  process.env.VOXELUME_API_ENDPOINT = endpoint + '/other'
  assert.equal((await submit()).status(), 403)
  process.env.VOXELUME_API_ENDPOINT = endpoint
  const empty = await submit({ messages: [{ role: 'user', content: '  ' }] })
  assert.equal(empty.status(), 400)
  missing = 'route'
  assert.match((await (await submit()).json()).error, /route not found/)
  assert.equal(requests.length, count + 1)
  missing = 'model'
  const failed = await submit()
  assert.equal(failed.status(), 404)
  const detail = (await failed.json()).error
  assert.match(detail, /Model not found/)
  assert.doesNotMatch(detail, /test-only/)
  assert.equal(requests.length, count + 3)
  missing = ''
  mode = 'interrupted'
  const interrupted = await page.request.post(site.url + '/api/generate', {
    headers: { Accept: 'application/x-ndjson' }, data: { messages: requests[0].body.messages },
  })
  const events = await interrupted.text()
  assert.match(events, /Provider interrupted/)
  assert.doesNotMatch(events, /test-only|"content"/)
  assert.equal(requests.length, count + 4)
  mode = 'json'
  status = 401
  const rejected = await submit()
  assert.equal(rejected.status(), 401)
  assert.match((await rejected.json()).error, /API key/)
  status = 302
  assert.equal((await submit()).status(), 502)
  console.log('Next.js same-origin requests, no-CORS provider, private endpoint controls and errors OK')
  console.log(
    'Server credentials, legacy cleanup, invalid plan, retry, cancellation, mobile layout OK',
  )
} catch (e) {
  process.exitCode = 1
  if (page) console.error(await page.innerText('#feedback', { timeout: 1000 }).catch(() => ''))
  throw e
} finally {
  try {
    await page?.unrouteAll({ behavior: 'wait' })
    await page?.close()
    if (record && page) console.log(await page.video().path())
  } finally {
    await run?.close()
    await browser?.close()
  }
  await site.close()
  await rm(storage, { recursive: true })
  await provider[Symbol.asyncDispose]()
}
