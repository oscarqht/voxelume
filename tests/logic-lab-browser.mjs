import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const { launchBrowser } = await import(process.env.ALPHA_BRO_BROWSER_LAUNCHER)
const shot = process.env.LOGIC_LAB_SCREENSHOT
const run = await launchBrowser(chromium, {
  webgl: true, mode: shot ? 'visual' : 'quick',
  context: { viewport: { width: 1280, height: 800 }, hasTouch: true },
})
const warnings = new Set(), errors = []
try {
  const page = await run.context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (/cpu|swiftshader|software fallback/i.test(m.text())) warnings.add(m.text().slice(0, 120)) })
  page.setDefaultTimeout(9000)
  await page.goto(new URL('../outputs/Voxelume.html', import.meta.url).href)
  await page.waitForSelector('#save:enabled', { state: 'attached' })
  const panel = page.locator('#circuit'), buttons = panel.locator('button[aria-pressed]')
  const wait = text => page.waitForFunction(t => document.querySelector('#circuit')?.textContent.includes(t), text)
  const load = async name => {
    const old = await page.$('#circuit')
    await page.setInputFiles('#picker', `outputs/logic-lab/${name}.schem`)
    if (old) await page.waitForFunction(el => !el.isConnected, old)
    await wait(name === 'Counter' ? 'Lamps · 000' : '0/1 active')
    console.log('Loaded', name)
  }
  await load('Staircase')
  for (const i of [0, 1, 0, 1]) {
    await buttons.nth(i).click()
    await wait(`${1 - i}/1 active`)
  }
  await load('Latch')
  await buttons.first().click()
  await wait('1/1 active')
  await buttons.nth(1).click()
  await wait('Locked')
  await buttons.first().click()
  await page.waitForTimeout(350)
  await wait('1/1 active')
  await buttons.nth(1).click()
  await wait('0/1 active')
  await load('Pulse')
  for (let n = 0; n < 2; n++) {
    await buttons.first().tap()
    await wait('1/1 active')
    await wait('0/1 active')
  }
  await load('Toggle')
  const released = () => panel.locator('button[aria-pressed="false"]').waitFor()
  for (const val of [1, 0]) {
    await buttons.first().tap()
    await released()
    await wait(`${val}/1 active`)
  }
  await load('Counter')
  for (let n = 1; n <= 8; n++) {
    await buttons.first().click()
    await released()
    await wait(`Lamps · ${(n % 8).toString(2).padStart(3, '0')}`)
    if (n === 5 && shot) await page.screenshot({ path: shot })
  }
  await buttons.first().click()
  await wait('Lamps · 001')
  await panel.getByText('Reset circuit').click()
  await wait('Lamps · 000')
  assert.deepEqual(errors, [])
  console.log('Passed all five circuits, counter wrap & reset')
} finally {
  console.log('Warnings', [...warnings], 'errors', errors)
  await run.close()
}
