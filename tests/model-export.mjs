import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from './site.mjs'

const out = 'outputs/export/'
await mkdir(out, { recursive: true })
const storage = await mkdtemp('outputs/.model-test-')
process.env.VOXELUME_BUILD_DIR = storage
const site = await preview()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const viewport = { width: 1480, height: 920 }
const p = await browser.newPage({
  viewport,
  recordVideo: { dir: 'node_modules/.export-video', size: viewport },
})
p.setDefaultTimeout(15000)
const shot = async (name) => {
  await p.waitForTimeout(600)
  await p.screenshot({ path: out + name + '.png' })
}
const ops = [
  ['fill', 'grass_block', 0, 0, 0, 20, 0, 16],
  ['fill', 'stone_bricks', 2, 1, 2, 18, 1, 14],
  ['shell', 'oak_planks', 4, 2, 4, 16, 7, 12],
  ['fill', 'glass', 5, 3, 12, 15, 5, 12],
  ['fill', 'spruce_log', 4, 2, 12, 4, 7, 12],
  ['fill', 'spruce_log', 16, 2, 12, 16, 7, 12],
  ['fill', 'oak_stairs[facing=north]', 7, 2, 13, 13, 2, 13],
  ['fill', 'oak_slab', 7, 2, 14, 13, 2, 14],
  ['fill', 'sea_lantern', 1, 5, 1, 1, 5, 1],
  ...Array.from({ length: 6 }, (_, i) => ['fill', 'dark_prismarine', 3, 8 + i, 3 + i, 17, 8 + i, 13 - i]),
]
try {
  await p.route('**/api/generate', (r) =>
    r.fulfill({ json: { content: JSON.stringify({ size: [21, 17, 17], ops }) } }),
  )
  await p.goto(site.url)
  await p.getByText('+ New Model', { exact: true }).click()
  await p.fill('.model-dialog input', 'Cabin')
  await p.getByText('Start with AI', { exact: true }).click()
  await p.waitForSelector('.ml-tools')
  await p.fill('#prompt', 'Build a teal roof cabin with a floating lantern')
  await p.click('#send')
  await p.waitForSelector('#send:enabled')
  assert.match(await p.innerText('#save-note'), /Saved to shared/)
  await p.click('#ai-close')
  await p.click('#export-model')
  await p.keyboard.press('Escape')
  await p.reload()
  await p.waitForSelector('.ml-tools')
  await p.click('#ai-close')
  await p.waitForSelector('#export-model:enabled')
  await shot('action')
  await p.click('#export-model')
  assert.ok(await p.isVisible('#download-schem'))
  await shot('selector')
  for (const f of ['glb', 'gltf', 'fbx', 'obj', 'ply', '3mf', 'stl']) {
    await p.click(`#export-panel [value="${f}"]`)
    if (f === '3mf') {
      await p.fill('#export-panel input', '0')
      assert(await p.isDisabled('#export-file'))
      await shot('invalid')
      await p.fill('#export-panel input', '30')
      await shot('warnings')
      await p.fill('#export-panel input', '105')
      await shot('printing')
      console.log(await p.innerText('#dimensions'), await p.innerText('#print-warnings'))
    }
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#export-file')])
    assert(dl.suggestedFilename().endsWith('.' + f + (['obj', 'gltf'].includes(f) ? '.zip' : '')))
    await dl.saveAs(out + 'Cabin.' + f + (['obj', 'gltf'].includes(f) ? '.zip' : ''))
    console.log('Downloaded', f)
    await p.waitForTimeout(500)
  }
  await shot('complete')
  await p.setViewportSize({ width: 390, height: 844 })
  await shot('mobile')
  assert(await p.locator('#export-panel').evaluate((e) => e.scrollWidth <= e.clientWidth))
  await p.keyboard.press('Escape')
  await p.click('#export-model')
  console.log('Mobile action and dialog OK')
} catch (e) {
  console.log(await p.innerText('#export-panel [role=status]'), await p.innerText('#save-note'))
  throw e
} finally {
  await p.close()
  await p.video().saveAs('node_modules/.export-video/flow.webm')
  await browser.close()
  await site.close()
  await rm(storage, { recursive: true })
}
