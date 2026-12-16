import { chromium } from 'playwright'
import { preview } from 'vite'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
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
const site = await preview({ preview: { port: 0, host: '127.0.0.1' } })
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const viewport = { width: 1440, height: 960 }
const record = process.env.RECORD === '1'
const page = await browser.newPage({
  viewport,
  recordVideo: record ? { dir: 'node_modules/.capture', size: viewport } : undefined,
})
page.setDefaultTimeout(12000)
const pause = (ms) => page.waitForTimeout(record ? ms : 50)
const shot = (name) => page.screenshot({ path: `outputs/ai-${name}.png` })
const requests = []
let response = initial
try {
  let catalogCalls = 0
  await page.route('**/models', (route) => {
    catalogCalls++
    return route.abort()
  })
  await page.route('https://vision.example/v1/chat/completions', async (route) => {
    const req = route.request()
    requests.push({ body: req.postDataJSON(), auth: req.headers().authorization })
    const content = JSON.stringify(response)
    await page.waitForTimeout(record ? 1600 : 400)
    await route.fulfill({ json: { choices: [{ message: { content } }] } })
  })
  await page.goto(site.resolvedUrls.local[0])
  await page.waitForSelector('#save:enabled')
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
  await page.click('#ai-toggle')
  await page.fill('#endpoint', 'https://vision.example/v1')
  assert.equal(catalogCalls, 0)
  await page.fill('#api-key', 'test-only')
  assert.equal(await page.locator('#model-choice, #model, #effort, #refresh-models').count(), 0)
  assert.equal(await page.getAttribute('#api-key', 'type'), 'password')
  await shot('settings')
  await pause(850)
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('voxelume.provider'))
    localStorage.setItem('voxelume.provider', JSON.stringify({ ...saved, model: 'old', effort: 'low' }))
  })
  await page.reload()
  await page.waitForSelector('#save:enabled')
  await page.click('#ai-toggle')
  assert.equal(await page.inputValue('#api-key'), 'test-only')
  assert.equal(await page.inputValue('#endpoint'), 'https://vision.example/v1')
  await page.setInputFiles('#references', [first, second, first])
  await page.click('#attachments button:last-child')
  await page.fill('#prompt', 'Simplify this cottage. Use a teal roof and a reading nook.')
  await shot('references')
  await pause(1300)
  await page.click('#send')
  await shot('progress')
  await page.waitForSelector('#schem')
  await pause(1400)
  await shot('initial')
  assert.equal(requests[0].auth, 'Bearer test-only')
  assert.equal(requests[0].body.model, 'openai::gpt-6.3-astra')
  assert.equal(requests[0].body.messages[1].content.length, 3)
  assert.equal(requests[0].body.reasoning_effort, 'high')
  response = patch
  await page
    .locator('#prompt')
    .pressSequentially('Make the roof red and add a brick chimney.', { delay: record ? 40 : 0 })
  await pause(450)
  await page.click('#send')
  await page.waitForSelector('#history p:nth-child(4)')
  await pause(1300)
  await shot('refined')
  assert.equal(requests[1].body.model, 'openai::gpt-6.3-astra')
  assert.equal(requests[1].body.reasoning_effort, 'high')
  const messages = requests[1].body.messages
  assert.deepEqual(messages[1], requests[0].body.messages[1])
  assert.match(messages.at(-1).content[0].text, /dark_prismarine/)
  const download = page.waitForEvent('download')
  await page.click('#schem')
  await (await download).saveAs('outputs/Cottage.schem')
  const sample = await decode(new Blob([await readFile('outputs/Cottage.schem')]))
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
  response = {}
  await page.fill('#prompt', 'Add skylights.')
  await page.click('#send')
  await page.waitForSelector('#send:visible')
  await shot('error')
  assert.match(await page.innerText('#feedback'), /Invalid/)
  assert.equal(await page.getAttribute('#schem', 'href'), previous)
  await page.click('#send')
  await page.click('#cancel')
  assert.match(await page.innerText('#feedback'), /Cancelled/)
  response = { size, ops: [['fill', 'glass', 6, 13, 13, 8, 13, 13]], summary: 'Added a skylight.' }
  await page.setInputFiles('#references', first)
  await page.click('#send')
  await page.waitForSelector('#history p:nth-child(6)')
  assert.equal(requests.at(-1).body.messages.length, 6)
  assert.equal(requests.at(-1).body.messages.at(-1).content.length, 2)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.click('#ai-toggle')
  await shot('mobile')
  assert.equal(await page.locator('aside').evaluate((a) => a.scrollWidth <= a.clientWidth), true)
  await page.click('#provider summary')
  assert.equal(catalogCalls, 0)
  await page.fill('#endpoint', 'https://other.example/v1')
  assert.equal(await page.inputValue('#api-key'), '')
  await page.click('#forget')
  assert.equal(await page.evaluate(() => localStorage.getItem('voxelume.provider')), null)
  // Mock only Vite's upstream fetch to exercise the local chat relay.
  const originalFetch = globalThis.fetch
  const forwarded = []
  try {
    const alpha = 'https://ai.alpha.insea.io/openai/v1'
    globalThis.fetch = async (url, options) => {
      if (!String(url).startsWith(alpha)) return originalFetch(url, options)
      const body = options.body ? await new Response(options.body).json() : null
      forwarded.push({ url, body, headers: options.headers })
      return Response.json({ choices: [{ message: { content: JSON.stringify(initial) } }] })
    }
    assert.equal(await page.inputValue('#endpoint'), alpha)
    await page.fill('#api-key', 'test-only')
    await page.click('#provider summary')
    await page.click('#restart')
    await page.setInputFiles('#references', first)
    await page.click('#send')
    await page.waitForSelector('#schem')
    assert.deepEqual(forwarded.map((r) => r.url), [alpha + '/chat/completions'])
    assert.equal(forwarded[0].body.model, 'openai::gpt-6.3-astra')
    assert.equal(forwarded[0].body.reasoning_effort, 'high')
    assert.equal(catalogCalls, 0)
    for (const request of forwarded) {
      assert.equal(request.headers.Authorization, 'Bearer test-only')
      assert.equal(request.headers.Cookie, undefined)
    }
    console.log('Alpha preview relay: Astra high, chat only OK (mock upstream)')
  } finally {
    globalThis.fetch = originalFetch
  }
  console.log(
    'Persistence, removal, invalid plan, retry, cancellation, mobile layout and clearing settings OK',
  )
} catch (e) {
  console.error(await page.innerText('#feedback'))
  throw e
} finally {
  await page.unrouteAll({ behavior: 'wait' })
  await page.close()
  if (record) console.log(await page.video().path())
  await browser.close()
  await site.close()
}
