import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { importedPlan } from '../src/generator-panel.ts'
import { preview } from './site.mjs'

const storage = await mkdtemp(join(tmpdir(), 'viewer-panels-'))
process.env.VOXELUME_BUILD_DIR = storage
const site = await preview()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const out = 'outputs/viewer-panels'
const desktop = { width: 1360, height: 850 }, mobile = { width: 390, height: 844 }
const id = crypto.randomUUID(), original = crypto.randomUUID(), other = crypto.randomUUID()
const defaults = async (page) => {
  await page.locator('#expand').waitFor()
  assert.equal(await page.locator('#ai-toggle').getAttribute('aria-expanded'), 'false')
  assert.equal(await page.locator('#ai').isVisible(), false)
  assert.equal(await page.locator('aside').isVisible(), false)
}
const shot = (page, name) => page.screenshot({ path: `${out}/${name}.png` })
const ready = (page) => page.locator('.ml-tools button').first().waitFor({ state: 'attached' })
const button = (page, name) => page.getByRole('button', { name, exact: true })
try {
  const file = await readFile('outputs/Cottage.schem')
  const image = (await sharp({ create: { width: 16, height: 16, channels: 3, background: '#119895' } }).jpeg().toBuffer()).toString('base64')
  const post = async (data) => {
    const res = await fetch(`${site.url}/api/models`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    assert.equal(res.status, 200, await res.text())
  }
  for (const [model, name, version] of [[id, 'Cottage', original], [other, 'Second Cottage', crypto.randomUUID()]]) {
    await post({ action: 'import', id: model, name, version, image, file: file.toString('base64') })
  }
  await post({ action: 'save', id, rev: 2, parent: original, version: crypto.randomUUID(), image,
    plan: await importedPlan(new File([file], 'Cottage.schem')), turn: { text: 'Keep the cottage', reply: 'Done', references: [] } })

  async function toggles(page, device) {
    await ready(page)
    await page.locator('#export-model:enabled').waitFor()
    await defaults(page)
    await shot(page, `${device}-default`)
    await page.locator('#expand').click()
    await page.locator('aside').waitFor()
    await shot(page, `${device}-settings`)
    await page.locator('#collapse').click()
    await page.locator('#ai-toggle').click()
    await button(page, 'Versions').waitFor()
    assert.equal(await page.locator('#ai-toggle').getAttribute('aria-expanded'), 'true')
    await shot(page, `${device}-chat`)
    await page.locator('#ai-close').click()
    await defaults(page)
  }

  const page = await browser.newPage({ viewport: desktop, recordVideo: { dir: storage, size: desktop } })
  const video = page.video()
  await page.goto(site.url)
  await page.locator('.ml-card > button').filter({ hasText: /^Cottage$/ }).click()
  await toggles(page, 'desktop')
  await page.close()
  await video.saveAs(`${out}/panel-toggles.webm`)
  console.log('Desktop: library entry and manual toggles passed')

  const phone = await browser.newPage({ viewport: mobile, isMobile: true, hasTouch: true })
  await phone.goto(`${site.url}/?model=${id}`)
  await toggles(phone, 'mobile')
  await phone.setViewportSize(desktop)
  await defaults(phone)
  await phone.close()
  console.log('Mobile: direct link, manual toggles, and resize passed')

  const nav = await browser.newPage({ viewport: desktop })
  await nav.goto(`${site.url}/?model=${id}`)
  await ready(nav)
  await defaults(nav)
  await nav.locator('#ai-toggle').click()
  await button(nav, 'Versions').click()
  await nav.locator('.ml-version').filter({ has: button(nav, 'Restore') }).getByRole('button', { name: 'Preview', exact: true }).click()
  await nav.waitForURL(/version=/)
  await ready(nav)
  await defaults(nav)
  await nav.locator('#ai-toggle').click()
  await button(nav, 'Preview · Back to active').waitFor()
  await button(nav, 'Cottage ▾').click()
  await button(nav, 'Second Cottage').click()
  await nav.waitForURL(`**/?model=${other}`)
  await ready(nav)
  await defaults(nav)
  await nav.goto(site.url)
  await button(nav, '+ New Model').click()
  await nav.locator('.model-dialog input').fill('New AI model')
  await button(nav, 'Start with AI').click()
  await nav.waitForURL(/model=/)
  await ready(nav)
  await nav.locator('#prompt').waitFor()
  assert.equal(new URL(nav.url()).searchParams.has('startWithAI'), false)
  await nav.reload()
  await ready(nav)
  await defaults(nav)
  console.log('Version preview, model switch, and explicit Start with AI passed')
} finally {
  await browser.close()
  await site.close()
  await rm(storage, { recursive: true, force: true })
}
