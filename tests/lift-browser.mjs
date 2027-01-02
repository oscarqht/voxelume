import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { compileGenerated } from '../src/generation.ts'
import { preset } from '../src/interview.ts'

const text = 'Three-floor elevator with automatic doors'
const { file } = await compileGenerated(
  preset(text),
  undefined,
  undefined,
  new AbortController().signal,
  () => {},
  undefined,
  text,
)
const { launchBrowser } = await import(process.env.ALPHA_BRO_BROWSER_LAUNCHER)
const viewport = { width: 1280, height: 800 }
const dir = process.env.LIFT_RECORD_DIR
const run = await launchBrowser(chromium, {
  webgl: true,
  mode: dir ? 'full' : 'quick',
  context: { viewport, ...(dir ? { recordVideo: { dir, size: viewport } } : {}) },
})
try {
  const page = await run.context.newPage()
  const errors = [],
    warnings = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (/cpu|swiftshader|software fallback/i.test(m.text())) warnings.push(m.text().slice(0, 120))
  })
  page.setDefaultTimeout(13000)
  const wait = async (text) => {
    try {
      await page.waitForFunction((t) => document.querySelector('#circuit')?.textContent.includes(t), text)
    } catch (e) {
      console.error('Expected', text, 'saw', await page.locator('#circuit').allTextContents(), errors)
      throw e
    }
  }
  await page.goto(new URL('../outputs/Voxelume.html', import.meta.url).href)
  await page.waitForSelector('#save:enabled', { state: 'attached' })
  console.log(
    'renderer',
    await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2')
      return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
    }),
  )
  await page.setInputFiles('#picker', {
    name: 'elevator.schem',
    mimeType: 'application/octet-stream',
    buffer: process.argv[2] ? await readFile(process.argv[2]) : Buffer.from(await file.arrayBuffer()),
  })
  await wait('F1 · Open')
  await page.getByRole('button', { name: 'F3', exact: true }).click()
  await wait('F3 · Open')
  await page.click('#walk')
  await page.keyboard.press('r')
  await wait('Walk · Y4')
  await page.keyboard.press('e')
  await wait('F1 · Open')
  const walk = async (key, until) => {
    await page.keyboard.down(key)
    try {
      await wait(until)
    } finally {
      await page.keyboard.up(key)
    }
  }
  await walk('w', 'On board · Y4')
  for (const to of [3, 2, 1]) {
    await page.keyboard.press(String(to))
    if (to === 3) {
      await wait('Y8 → F3 · Locked')
      await wait('On board · Y8')
    }
    await wait(`F${to} · Open`)
    await wait(`On board · Y${4 * to}`)
    console.log('arrival', await page.locator('#circuit').innerText())
    await walk('s', `Walk · Y${4 * to}`)
    if (to !== 1) await walk('w', `On board · Y${4 * to}`)
  }
  console.log('CPU warnings', warnings)
  assert.deepEqual(errors, [])
  if (dir) {
    await page.close()
    console.log('Recording:', await page.video().path())
  }
} finally {
  await run.close()
}
