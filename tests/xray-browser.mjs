import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { write, Int16, Int32 } from 'nbtify'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { preview } from './site.mjs'

// The only red blocks are inside, behind solid walls, on a stepped dais.
async function hall(open) {
  const ids = []
  for (let y = 0; y < 10; y++) for (let z = 0; z < 13; z++) for (let x = 0; x < 17; x++) {
    const dx = Math.abs(x - 8), dz = Math.abs(z - 6)
    const roof = 7 + Math.floor((6 - dz) / 3)
    let id = 0
    if (!y) id = 1
    else if (y === roof && !open) id = 3
    else if ((dx === 8 || dz === 6) && y < roof && !(open && z === 12 && dx < 3))
      id = x % 4 === 0 && dz === 6 || dx === 8 && z % 4 === 0 || y === 6 ? 3 : 2
    else if (dx <= 2 && dz <= 2 && y <= 3 - Math.max(dx, dz)) id = 4
    else if (dx === 5 && dz === 3 && y <= 5) id = y === 5 ? 5 : 6
    else if (dx === 0 && dz === 0 && y <= 5) id = 5
    ids.push(id)
  }
  const names = ['air', 'oak_planks', 'smooth_quartz', 'deepslate_tiles', 'red_concrete', 'glowstone', 'gold_block']
  return Buffer.from(await write({
    Width: new Int16(17), Length: new Int16(13), Height: new Int16(10), Version: new Int32(2),
    Palette: Object.fromEntries(names.map((name, i) => ['minecraft:' + name, new Int32(i)])),
    BlockData: Int8Array.from(ids),
  }, { rootName: 'Schematic', compression: 'gzip' }))
}

const dir = 'outputs/xray'
await mkdir(dir, { recursive: true })
const site = await preview()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
try {
  const viewport = { width: 1280, height: 800 }
  const page = await browser.newPage({ viewport, recordVideo: { dir: 'node_modules/.xray-video', size: viewport } })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => { if (msg.text().includes('Shader Error')) errors.push(msg.text()) })
  const button = page.getByRole('button', { name: 'X-ray', exact: true })
  const state = async on => assert.equal(await button.getAttribute('aria-pressed'), String(on))
  const load = async open => {
    const name = open ? 'Courtyard.schem' : 'Lantern Hall.schem'
    await page.setInputFiles('#picker', { name, buffer: await hall(open), mimeType: 'application/octet-stream' })
    await page.waitForFunction(name => document.body.innerText.includes(name.split('.')[0]), name)
    await page.waitForTimeout(1200)
  }
  const shot = async name => {
    await page.waitForTimeout(700)
    const png = await page.screenshot(name ? { path: `${dir}/${name}.png` } : {})
    const pixels = await sharp(png).extract({ left: 220, top: 135, width: 730, height: 530 }).removeAlpha().raw().toBuffer()
    let red = 0
    for (let i = 0; i < pixels.length; i += 3)
      if (pixels[i] > 90 && pixels[i] > pixels[i+1] * 1.6 && pixels[i] > pixels[i+2] * 1.6) red++
    console.log(name ?? 'restored', 'red pixels:', red)
    return { pixels, red }
  }
  await page.goto(site.url + '/?viewer')
  await page.locator('#export-model:enabled').waitFor()
  await state(false)
  await load(false)
  const count = await page.innerText('#count')
  console.log('Enclosed hall:', count, 'video starts at', await page.evaluate(() => performance.now()))
  const normal = await shot('normal')
  await button.click()
  await state(true)
  const ghost = await shot('ghost')
  await page.mouse.move(540, 410)
  await page.mouse.down()
  await page.mouse.move(810, 490, { steps: 32 })
  await page.mouse.up()
  await page.waitForTimeout(1200)
  const rotated = await shot('rotated')
  await button.click()
  await state(false)
  const second = await shot('normal-rotated')
  await page.waitForTimeout(900)
  console.log('Video ends at', await page.evaluate(() => performance.now()))
  assert.ok(ghost.red > normal.red + 100 && rotated.red > second.red + 100)
  assert.ok(!normal.pixels.equals(second.pixels))
  await button.press('Space')
  await state(true)
  await shot()
  await button.press('Enter')
  await state(false)
  const restored = await shot()
  const delta = restored.pixels.reduce((n, c, i) => n + Math.abs(c - second.pixels[i]), 0) / restored.pixels.length
  console.log('Restoration mean absolute channel difference:', delta)
  assert.ok(delta < 1)
  assert.equal(await page.innerText('#count'), count)
  await load(true)
  const exportModel = async () => {
    await page.click('#export-model')
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#export-file')])
    await page.keyboard.press('Escape')
    assert.match(file.suggestedFilename(), /\.glb$/)
    return readFile(await file.path())
  }
  const bytes = await exportModel()
  await shot('open')
  await button.click()
  const courtyard = await shot('open-ghost')
  assert.ok(courtyard.red > 100)
  assert.ok(bytes.equals(await exportModel()))
  console.log('GLB exports byte-identical with X-ray off and on:', bytes.length, 'bytes')
  await page.reload()
  await page.locator('#export-model:enabled').waitFor()
  await state(false)
  assert.deepEqual(errors, [])
  await page.close()
  console.log('PASS: mouse, keyboard, rotation, restoration, open build and fresh session', await page.video().path())
} finally {
  await browser.close()
  await site.close()
}
