import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { write, Int16, Int32 } from 'nbtify'
import { preview } from './site.mjs'

const site = await preview()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
try {
  const viewport = { width: 1280, height: 800 }
  const page = await browser.newPage({ viewport, recordVideo: { dir: 'dist', size: viewport } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 500)) })
  await page.goto(site.url)
  await page.waitForSelector('#save:enabled')
  await page.setInputFiles('#picker', 'outputs/Twin Falls.schem')
  await page.locator('#name').filter({ hasText: 'Twin Falls' }).waitFor()
  const start = Date.now()
  let first
  for (const [ms, name] of [[0, 'floating'], [2350, 'waterfall'], [12000, 'basin'], [13200, 'reaction']]) {
    await page.waitForTimeout(Math.max(0, start + ms - Date.now()))
    if (name === 'reaction') {
      await page.click('[title="Top view"]')
      await page.waitForTimeout(900)
    }
    const png = await page.screenshot({ path: `outputs/${name}.png` })
    const pixels = await sharp(png).extract({ left: 240, top: 140, width: 800, height: 510 }).removeAlpha().raw().toBuffer()
    first ??= pixels
    let changed = 0
    for (let i = 0; i < pixels.length; i += 3)
      if (Math.abs(pixels[i] - first[i]) + Math.abs(pixels[i+2] - first[i+2]) > 40) changed++
    console.log(name, Date.now() - start, 'ms, changed pixels vs first:', changed)
    if (ms) assert.ok(changed > 1000)
  }
  await page.waitForTimeout(1300)
  await page.close()
  await page.video().saveAs('dist/fluid.webm')
  // The same checkerboard under 1, 5 and 11 layers of water, seen from above.
  const pool = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  pool.on('pageerror', e => errors.push(e.message))
  pool.on('console', m => { if (m.type() === 'error' || /GL_INVALID/.test(m.text())) errors.push(m.text()) })
  const ids = new Int8Array(36 * 20 * 13)
  for (let x = 0; x < 36; x++) for (let z = 0; z < 20; z++) for (let y = 0; y < 13; y++) {
    const floor = [11, 7, 1][Math.floor(x / 12)]
    ids[x + 36 * (z + 20 * y)] = y > floor ? 1 : y === floor ? 2 + (x + z) % 2 : 4
  }
  const palette = ['air', 'water', 'white_concrete', 'black_concrete', 'stone']
  const data = await write({
    Width: new Int16(36), Length: new Int16(20), Height: new Int16(13), Version: new Int32(2),
    Palette: Object.fromEntries(palette.map((name, i) => ['minecraft:' + name, new Int32(i)])),
    BlockData: ids,
  }, { rootName: 'Schematic', compression: 'gzip' })
  await pool.goto(site.url)
  await pool.waitForSelector('#save:enabled')
  await pool.setInputFiles('#picker', { name: 'Depth.schem', buffer: Buffer.from(data), mimeType: 'application/octet-stream' })
  await pool.locator('#name').filter({ hasText: 'Depth' }).waitFor()
  await pool.click('[title="Top view"]')
  await pool.uncheck('#clouds')
  await pool.waitForTimeout(600)
  const image = await pool.screenshot()
  const scores = []
  for (const left of [242, 502, 762]) {
    const crop = await sharp(image).extract({ left, top: 350, width: 130, height: 150 }).greyscale().raw().toBuffer()
    let total = 0, squared = 0
    for (let i = 1; i < crop.length; i++) {
      if (i % 130 === 0) continue
      const edge = Math.abs(crop[i] - crop[i - 1])
      total += edge
      squared += edge * edge
    }
    scores.push(squared / total)
  }
  console.log('Checkerboard edge sharpness, shallow to deep:', scores)
  assert.ok(scores[0] > 1.5 * scores[1] && scores[1] > 1.5 * scores[2] && scores[2] > 0)
  await pool.click('#fly')
  await pool.locator('#fly[aria-pressed=true]').waitFor()
  await pool.setViewportSize({ width: 1050, height: 760 })
  await pool.waitForTimeout(400)
  await pool.keyboard.press('Escape')
  await pool.waitForSelector('nav')
  await pool.close()
  assert.deepEqual(errors, [])
  console.log('PASS: production Chrome import, canvas changes, camera switch, no browser errors')
} finally {
  await browser.close()
  await site.close()
}
