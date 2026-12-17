import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { zipSync } from 'three/addons/libs/fflate.module.js'
import { preview } from './site.mjs'

const root = 'assets/minecraft/textures/block/'
const tile = async (a, b) => {
  const bytes = Buffer.alloc(16 * 16 * 3)
  for (let i = 0; i < 256; i++) bytes.writeUIntBE((i % 7 < 2 || i % 19 < 3) ? a : b, i * 3, 3)
  return sharp(bytes, {raw: {width: 16, height: 16, channels: 3}}).png().toBuffer()
}
const buffer = Buffer.from(zipSync({
  [root + 'cherry_leaves.png']: await tile(0x39bfb4, 0x126761),
  [root + 'deepslate_tiles.png']: [await tile(0xb86336, 0x8b3017), {level: 0}],
  [root + 'stone.png']: new Uint8Array(100),
  'other/dirt.png': await tile(0, 0),
}))
const site = await preview()
const browser = await chromium.launch({channel: 'chrome', args: ['--enable-unsafe-swiftshader']})
try {
  for (const offline of [false, true]) {
    const viewport = {width: 1440, height: 900}
    const recordVideo = offline && process.env.PACK_VIDEO ? {dir: process.env.PACK_VIDEO, size: viewport} : undefined
    const page = await browser.newPage({viewport, recordVideo})
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => { if (offline && /^https?:/.test(r.url())) errors.push(r.url()) })
    page.setDefaultTimeout(15000)
    await page.goto(offline ? pathToFileURL('outputs/Voxelume.html').href : site.url)
    await page.waitForSelector('#save:enabled')
    const capture = async name => {
      await page.waitForTimeout(recordVideo ? 1800 : 650)
      const screenshot = await page.screenshot({path: offline ? `outputs/pack-${name}.png` : undefined})
      return sharp(screenshot).extract({left:200, top:110, width:900, height:650}).raw().toBuffer()
    }
    const original = await capture('controls')
    const chooser = page.waitForEvent('filechooser')
    await page.click('#pack-open')
    await (await chooser).setFiles({name:'Copper Grove.zip', mimeType:'application/zip', buffer})
    await page.waitForSelector('#pack-reset')
    assert.match(await page.innerText('#pack-status'), /2 replaced/)
    const applied = await capture('partial')
    const changed = applied.reduce((n, v, i) => n + (Math.abs(v - original[i]) > 12), 0)
    assert.ok(changed > 10000 && changed < applied.length / 2)
    await page.setInputFiles('#pack-file', {name:'broken.zip', mimeType:'application/zip', buffer:Buffer.from('invalid')})
    await page.waitForSelector('#pack-error')
    assert.ok((await capture('error')).equals(applied), 'failed import must preserve previous pack')
    await page.click('#pack-reset')
    assert.ok((await capture('restored')).equals(original), 'reset must restore identical scene pixels')
    assert.equal(await page.innerText('#count'), '12,425 blocks')
    assert.deepEqual(errors, [])
    console.log(offline ? 'Offline (no HTTP)' : 'Web', changed, 'RGB channels changed; partial pack, invalid ZIP retention and exact reset passed')
    await page.close()
    if (recordVideo) console.log(await page.video().path())
  }
} finally {
  await browser.close()
  await site.close()
}
