import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { preview } from './site.mjs'

const baseline = process.argv.includes('--baseline')
const label = baseline ? 'before' : 'after'
const storage = await mkdtemp(join(tmpdir(), 'viewer-startup-'))
process.env.VOXELUME_BUILD_DIR = storage
const site = await preview()
let browser
try {
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
  const id = crypto.randomUUID()
  const file = await readFile('outputs/Cottage.schem')
  const image = await sharp('outputs/export/cottage.png').resize({ width: 480 }).jpeg().toBuffer()
  const response = await fetch(`${site.url}/api/models`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'import', id, version: crypto.randomUUID(), name: 'Cottage',
      file: file.toString('base64'), image: image.toString('base64') }),
  })
  assert.equal(response.status, 200, await response.text())

  for (const [route, search] of [['home', ''], ['model', `?model=${id}`], ['standalone', '?viewer']]) {
    for (const delayed of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 1360, height: 850 }, colorScheme: 'dark' })
      page.setDefaultTimeout(15000)
      await page.addInitScript(() => {
        // Sample the render state before each frame, starting before app scripts run.
        window.settingsFrames = []
        const sample = (time) => {
          const panel = document.querySelector('aside[aria-label="Render settings"]')
          if (panel?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
              !document.querySelector('.models-home')) window.settingsFrames.push(Math.round(time))
          requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      })
      let release = () => {}
      let held = 0
      if (delayed) await page.route('**/_next/static/**', async (request) => {
        if (request.request().resourceType() === 'script') {
          held++
          await gate
        }
        await request.continue()
      })
      let gate
      try {
        for (const reload of [false, true]) {
          if (delayed) gate = new Promise((resolve) => { release = resolve })
          held = 0
          if (reload) await page.reload({ waitUntil: 'commit' })
          else await page.goto(site.url + '/' + search, { waitUntil: 'commit' })
          const panel = page.getByRole('complementary', { name: 'Render settings', includeHidden: true })
          if (delayed) {
            // Wait for the SSR layout and two paint opportunities before releasing scripts.
            await page.waitForFunction(() => {
              const panel = document.querySelector('aside')
              return panel && getComputedStyle(panel).position === 'absolute'
            })
            await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
            assert.ok(held > 0, 'Next.js scripts should still be held')
            if (!reload && route !== 'standalone') await page.screenshot({ path: `outputs/startup-${label}-${route}.png` })
            release()
          }
          if (route === 'home') {
            await page.locator('.models-home h1').filter({ hasText: 'Shared library' }).waitFor()
            const cover = page.locator('.ml-card').filter({ hasText: 'Cottage' }).locator('img')
            await cover.waitFor()
            await cover.evaluate((image) => image.decode())
          } else {
            await page.locator('#modes').waitFor()
            assert.match(await page.locator('#count').innerText(), /[1-9][\d,]* blocks?/)
            assert.equal(await panel.isVisible(), route === 'standalone')
          }
          const frames = await page.evaluate(() => window.settingsFrames)
          console.log(`${label} ${route} ${delayed ? 'delayed' : 'normal'} ${reload ? 'reload' : 'cold'}: ${frames.length} pre-ready frames with settings visible; content ready`)
          if (route !== 'standalone') {
            if (!baseline) assert.deepEqual(frames, [], 'Settings painted before route readiness')
            else if (delayed) assert.ok(frames.length > 0, 'Expected to reproduce the settings flash')
            if (delayed && !reload) await page.screenshot({ path: `outputs/startup-${label}-${route}-ready.png` })
          } else if (delayed) {
            assert.ok(frames.length > 0, 'Standalone should retain its visible settings')
          }
          if (route === 'model') {
            await page.locator('#expand').click()
            await panel.waitFor()
            await page.locator('#collapse').click()
            await panel.waitFor({ state: 'hidden' })
            console.log(`${label} model: manual settings open/close passed`)
          }
        }
      } finally {
        release()
        await page.close()
      }
    }
  }
} finally {
  await browser?.close()
  await site.close()
  await rm(storage, { recursive: true, force: true })
}
