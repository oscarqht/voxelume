import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import { preview } from './site.mjs'

const storage = await mkdtemp(join(tmpdir(), 'selection-'))
process.env.VOXELUME_BUILD_DIR = storage
const site = await preview()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ colorScheme: 'light' })
  page.setDefaultTimeout(6000)
  const api = site.url + '/api/models'
  for (const name of ['Town', 'House', 'Bridge', 'Tower', 'Gate']) {
    const data = { id: crypto.randomUUID(), name, action: name === 'Town' ? 'project' : 'create' }
    assert.ok((await page.request.post(api, { data })).ok())
  }
  await page.goto(site.url)
  const cards = page.locator('.ml-card > button')
  const selected = page.locator('.ml-card > [aria-pressed=true]')
  const town = page.locator('.ml-folder').filter({ hasText: 'Town' })
  const color = () => cards.first().evaluate((el) => getComputedStyle(el.parentElement).backgroundColor)
  assert.equal(await color(), 'rgb(255, 255, 255)')
  await page.emulateMedia({ colorScheme: 'dark' })
  assert.equal(await color(), 'rgb(32, 38, 47)')
  const toggle = (i) => cards.nth(i).click({ modifiers: ['Meta'] })
  await toggle(0)
  await toggle(2)
  assert.equal(await selected.count(), 2)
  await toggle(2)
  assert.equal(await selected.count(), 1)
  await page.keyboard.press('Escape')
  assert.equal(await selected.count(), 0)
  await toggle(2)
  await cards.first().click({ modifiers: ['Shift'] })
  assert.equal(await selected.count(), 3)
  await cards.first().dragTo(town)
  await town.locator('small:text-is("3")').waitFor()
  await page.reload()
  await town.locator('button').first().click()
  assert.equal(await cards.count(), 3)
  await page.emulateMedia({ colorScheme: 'light' })
  // The destination appears only after the pointer crosses the drag threshold.
  const { x, y } = await cards.first().boundingBox()
  await page.mouse.move(x + 60, y + 60)
  await page.mouse.down()
  await page.mouse.move(x + 60, y + 30, { steps: 5 })
  await page.locator('.ml-folder').filter({ hasText: 'Unorganized' }).hover()
  await page.mouse.up()
  await cards.nth(2).waitFor({ state: 'detached' })
  assert.equal(await cards.count(), 2)
  await cards.first().click()
  await page.waitForURL(/model=/)
  console.log('Selection, group drop, reload, single drop, open and live themes passed')
} finally {
  await browser.close()
  await site.close()
  await rm(storage, { recursive: true })
}
