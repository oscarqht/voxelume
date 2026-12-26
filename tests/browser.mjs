import { chromium } from 'playwright'
import { preview } from './site.mjs'
import { write, Int16, Int32 } from 'nbtify'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const site = await preview()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 400))
  })
  page.on('pageerror', (err) => errors.push(err.message))
  const ready = async () => {
    await page.locator('#export-model:enabled').waitFor()
    await page.evaluate(
      () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    assert.equal(await page.locator('#count').innerText(), '12,425 blocks')
  }
  try {
    await page.goto(site.url + '/?viewer')
    await ready()
    const screenshot = await page.screenshot({ path: 'outputs/preview.png' })
    assert.ok(screenshot.length > 250000)
    assert.equal(await page.locator('aside').evaluate((a) => a.scrollWidth <= a.clientWidth), true)
    await page.click('#placement')
    const ranges = () => page.locator('#ranges > span > span').allTextContents()
    assert.deepEqual(await ranges(), ['0 … +45', '0 … +29', '0 … +32'])
    assert.equal(await page.innerText('#relative'), '0–32 behind · 0–45 right')
    const marks = page.locator('#measurements')
    await marks.waitFor()
    await page.waitForFunction(() => document.querySelector('#measurements').width === 1440)
    await page.screenshot({ path: 'outputs/placement.png' })
    const north = await marks.evaluate((c) => c.toDataURL())
    await page.selectOption('#facing', { index: 1 })
    assert.equal(await page.innerText('#relative'), '0–45 ahead · 0–32 right')
    assert.deepEqual(await ranges(), ['0 … +45', '0 … +29', '0 … +32'])
    await page.waitForFunction((png) => document.querySelector('#measurements').toDataURL() !== png, north)
    await page.click('#walk')
    assert.ok(await marks.isHidden())
    await page.locator('#overview').press('Enter')
    await marks.waitFor()
    await page.click('#placement')
    assert.ok(await marks.isHidden())
    console.log('Production build: player, orientation, dimensions and Orbit restoration OK')
    const network = []
    page.on('request', (r) => {
      if (/^https?:/.test(r.url())) network.push(r.url())
    })
    await page.goto(new URL('../outputs/Voxelume.html', import.meta.url).href)
    await ready()
    const axis = () => page.locator('#gizmo button').first().getAttribute('style')
    const initial = await axis()
    await page.mouse.move(500, 410)
    await page.mouse.down()
    await page.mouse.move(610, 500)
    await page.mouse.up()
    await page.waitForFunction(
      (s) => document.querySelector('#gizmo button').getAttribute('style') !== s,
      initial,
    )
    for (const selector of [
      '#pan',
      '#orbit',
      '#in',
      '#out',
      '#fit',
      '#views>button',
      '#angles button:nth-child(2)',
    ])
      await page.click(selector)
    assert.equal(await page.locator('#view').innerText(), 'Front')
    await page.click('#views>button')
    await page.click('#angles button:first-child')
    const dial = page.locator('#dial')
    await dial.click({ position: { x: 91, y: 48 } })
    assert.equal(await page.innerText('#time'), '18:00')
    assert.ok(await page.getByRole('radio', { name: 'Dynamic sky' }).isChecked())
    await page.click('#export-model')
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#save')])
    assert.equal(file.suggestedFilename(), 'Sakura Cottage.png')
    await file.saveAs('outputs/sunset.png')
    const png = await readFile('outputs/sunset.png')
    assert.equal(png.readUInt32BE(16), 1440)
    assert.equal(png.readUInt32BE(20), 832)
    assert.ok(png.length > 200000)
    console.log('Offline: orbit, camera presets, zoom controls and sunset PNG export OK')
    const charcoal = page.getByRole('radio', { name: 'Charcoal' })
    const sage = page.getByRole('radio', { name: 'Sage' })
    await sage.check()
    await page.fill('#angle', '90')
    assert.ok(await sage.isChecked())
    for (let i = 0; i < 6; i++) await dial.press('PageUp')
    assert.equal(await page.innerText('#time'), '00:00')
    assert.ok(await sage.isChecked())
    for (const id of ['shadows', 'ao', 'bloom', 'clouds', 'cloudShade', 'haze', 'reflections'])
      await page.click('#' + id)
    await charcoal.check()
    await dial.press('ArrowLeft')
    assert.equal(await page.innerText('#time'), '23:59')
    assert.ok(await charcoal.isChecked())
    await page.fill('#angle', '43')
    await page.fill('#exposure', '80')
    await page.click('#reset')
    assert.equal(await page.locator('input:checked').count(), 8)
    assert.ok(await page.getByRole('radio', { name: 'Dynamic sky' }).isChecked())
    assert.equal(await page.inputValue('#angle'), '152')
    const choose = (name, buffer) =>
      page.setInputFiles('#picker', { name, buffer, mimeType: 'application/octet-stream' })
    await choose('invalid.schem', Buffer.from('broken'))
    await page.waitForFunction(() => {
      const m = document.querySelector('#status')
      return !m.hidden && !m.innerText.includes('Building')
    })
    assert.equal(await page.locator('#count').innerText(), '12,425 blocks')
    const data = await write(
      {
        Width: new Int16(2),
        Height: new Int16(1),
        Length: new Int16(1),
        Version: new Int32(2),
        Palette: { 'minecraft:gold_block': new Int32(0) },
        BlockData: Int8Array.of(0, 0),
      },
      { rootName: 'Schematic', compression: 'gzip' },
    )
    await page.click('#placement')
    await page.click('#walk')
    await choose('Gold.schem', Buffer.from(data))
    await page.getByText('2 blocks', { exact: true }).waitFor()
    assert.equal(await page.locator('#size').innerText(), '2 × 1 × 1')
    assert.ok(await page.isVisible('nav'))
    await marks.waitFor()
    assert.deepEqual(await ranges(), ['0 … +1', '0 … 0', '0 … 0'])
    assert.match(await page.innerText('#placement-warning'), /minimum corner.*overlaps/)
    await page.click('#shadows')
    await page.click('#fly')
    // Fly inherits the orbit camera. Respawn on the imported blocks before walking off.
    await page.keyboard.press('r')
    await page.waitForFunction(() => Number(document.querySelector('#coords').textContent.split('/')[1]) === 1)
    assert.match(await page.locator('#coords').textContent(), /\/\s*1\.0\s*\//)
    await page.keyboard.press('f')
    await page.keyboard.down('s')
    await page.waitForFunction(() => {
      const [, y, z] = document.querySelector('#coords').textContent.split('/').map(Number)
      return y === 0 && z > 4
    })
    await page.keyboard.up('s')
    console.log('Walked off imported blocks onto the floor with shadows disabled')
    await page.keyboard.press('Escape')
    await page.locator('#lock').waitFor()
    await page.click('#file')
    await page.click('#demo')
    await page.getByText('12,425 blocks', { exact: true }).waitFor()
    assert.ok(await page.isVisible('nav'))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('#expand').waitFor()
    await page.reload()
    await ready()
    await page.screenshot({ path: 'outputs/mobile.png' })
    await page.click('#placement')
    await marks.waitFor()
    await page.selectOption('#facing', { index: 2 })
    assert.equal(await page.innerText('#relative'), '0–32 ahead · 0–45 left')
    await page.screenshot({ path: 'outputs/placement-mobile.png' })
    await page.click('#placement')
    await page.click('#expand')
    await page.getByRole('radio', { name: 'Lavender' }).check()
    await page.screenshot({ path: 'outputs/mobile-controls.png' })
    await page.click('#collapse')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(network, [])
    assert.deepEqual(errors, [])
    console.log(
      'Lighting controls, invalid file recovery, v2 import, sample reload, mobile layout and zero offline HTTP requests OK',
    )
  } catch (e) {
    process.exitCode = 1
    console.error(errors, await page.locator('#status').textContent())
    throw e
  }
} finally {
  await browser.close()
  await site.close()
}
