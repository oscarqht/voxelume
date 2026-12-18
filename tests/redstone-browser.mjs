import { chromium } from 'playwright'
import { preview } from './site.mjs'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { compile } from '../src/generation.ts'
import { switchboard } from '../src/designs.ts'
const dir = 'outputs/redstone/'
await mkdir(dir, { recursive: true })
const storage = await mkdtemp(join(tmpdir(), 'redstone-test-'))
process.env.VOXELUME_BUILD_DIR = storage
const site = await preview(),
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const viewport = { width: 1360, height: 900 }
const page = await browser.newPage({ viewport, recordVideo: { dir: storage, size: viewport } })
page.setDefaultTimeout(12000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const shot = async (name) => {
  await page.waitForTimeout(650)
  await page.screenshot({ path: dir + name + '.png' })
  console.log(name)
}
const click = (t) => page.getByText(t, { exact: true }).first().click()
try {
  await page.goto(site.url)
  await page.waitForSelector('#save:enabled')
  await page.click('#ai-toggle')
  await page.fill('#prompt', 'Build a furnished cottage with a retractable floor and basement')
  await page.click('#send')
  await page.waitForSelector('#interview fieldset')
  assert.equal(await page.locator('#circuit').count(), 0)
  await click('Two buttons · upstairs and basement')
  await page.locator('#interview input').last().fill('Entire 2×6 floor, oak')
  await shot('interview')
  await page.click('#send')
  await click('Toggle until pressed again')
  await shot('timing')
  await page.click('#send')
  await page.waitForSelector('#circuit')
  await page.waitForSelector('#send:enabled')
  await shot('resolved')
  const uri = await page.getAttribute('#schem', 'href')
  assert.ok(uri.startsWith('data:'))
  await writeFile(dir + 'Switchback.schem', Buffer.from(uri.split(',')[1], 'base64'))
  await page.click('#ai-close')
  await page.click('#views > button')
  await click('Top')
  await click('Cutaway')
  await shot('closed')
  const toggle = async (y, n) => {
    await click('button · Y' + y)
    await page.waitForFunction(
      (n) => document.querySelector('#circuit strong')?.textContent === n + '/12 active',
      n,
    )
    await page.waitForTimeout(1600)
  }
  await toggle(5, 0)
  await shot('open')
  await click('Show below')
  await shot('basement')
  await click('Show all')
  await page.click('#walk')
  await shot('landing')
  await page.keyboard.down('w')
  await page.waitForTimeout(1500)
  await page.keyboard.up('w')
  await shot('cellar-walk')
  await page.keyboard.press('e')
  await page.waitForFunction(() => document.querySelector('#circuit strong')?.textContent === '12/12 active')
  await page.waitForTimeout(1500)
  await page.click('#overview')
  await click('Cutaway')
  await shot('restored')
  await toggle(3, 0)
  await shot('reopened')
  await click('Reset circuit')
  assert.equal(await page.textContent('#circuit strong'), '12/12 active')
  for (const door of [false, true]) {
    const { file } = await compile(switchboard(door))
    await page.setInputFiles('#picker', {
      name: door ? 'door.schem' : 'lamp.schem',
      mimeType: file.type,
      buffer: Buffer.from(await file.arrayBuffer()),
    })
    await page.waitForSelector('#circuit button:has-text("lever")')
    await page.waitForTimeout(500)
    await click('lever · Y1')
    await page.waitForFunction(
      (n) => document.querySelector('#circuit strong')?.textContent === n,
      nLabel(door),
    )
    await shot(door ? 'door' : 'lamp')
  }
  function nLabel(door) {
    return door ? '2/2 active' : '1/1 active'
  }
  assert.deepEqual(errors, [])
  console.log('PASS: generated, downloaded, toggled both levels, reset, imported lamp and door')
  await page.close()
  await page.video().saveAs(dir + 'interaction.webm')
} catch (e) {
  console.log(errors, await page.locator('#feedback,#circuit').allTextContents())
  throw e
} finally {
  await browser.close()
  await site.close()
  await rm(storage, { recursive: true, force: true })
}
