import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import sharp from 'sharp'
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
  assert.deepEqual(errors, [])
  console.log('PASS: production Chrome import, canvas changes, camera switch, no browser errors')
} finally {
  await browser.close()
  await site.close()
}
