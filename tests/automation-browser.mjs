import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { fileURLToPath } from 'node:url'

const { launchBrowser } = await import(process.env.ALPHA_BRO_BROWSER_LAUNCHER)
const run = await launchBrowser(chromium, { webgl: true, context: { hasTouch: true, viewport: { width: 1280, height: 800 } } })
const errors = [], warnings = new Set()
try {
  const page = await run.context.newPage()
  page.setDefaultTimeout(18000)
  page.on('pageerror',e => errors.push(e.message))
  page.on('console',m => { if (/cpu|swiftshader|software fallback/i.test(m.text())) warnings.add(m.text().slice(0,150)) })
  await page.goto(new URL('../outputs/Voxelume.html',import.meta.url).href)
  await page.waitForSelector('#save:enabled',{state:'attached'})
  console.log('renderer',await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
  }))
  const panel = page.locator('#circuit')
  const load = name => page.setInputFiles('#picker',fileURLToPath(new URL(`../outputs/automation/${name}.schem`,import.meta.url)))
  async function wait(text) {
    try { await panel.getByText(text,{exact:false}).first().waitFor() }
    catch (error) { console.log('Expected',text,'got',await panel.allTextContents(),errors); throw error }
  }
  // Canvas coordinates of the wall lever in Front view at each fixed viewport.
  async function front() {
    await page.click('#views > button')
    await page.getByText('Front',{exact:true}).first().click()
    await page.waitForTimeout(500)
  }
  await load('Vault')
  await wait('Closed · 0/9 clear')
  const lever = panel.locator('button[aria-pressed]')
  await front()
  await page.mouse.click(197,374)
  await wait('Open · 9/9 clear')
  await panel.getByText('Cutaway').tap()
  await panel.getByText('Show below').tap()
  await panel.getByText('Show all').tap()
  await lever.tap()
  await wait('Closed · 0/9 clear')
  console.log('Vault',await panel.innerText())
  await page.setViewportSize({width:390,height:844})
  await load('Warehouse')
  await wait('Intake 5 · Locked')
  await front()
  await page.touchscreen.tap(65,386)
  await wait('Iron 1 · Gold 2 · Diamond 1 · Overflow 1')
  await wait('Intake 0 · Idle')
  await panel.getByText('Add batch').tap()
  await wait('Iron 2 · Gold 4 · Diamond 2 · Overflow 2')
  console.log('Warehouse',await panel.innerText())
  await panel.getByText('Reset circuit').click()
  await wait('Intake 5 · Locked')
  await wait('Iron 0 · Gold 0 · Diamond 0 · Overflow 0')
  await page.setViewportSize({width:1280,height:800})
  await load('VaultWarehouse')
  await wait('Closed · 0/9 clear · Intake 5 · Locked')
  assert.equal(await lever.count(),2)
  await page.click('#walk')
  await page.keyboard.press('r')
  await page.waitForFunction(() => Number(document.querySelector('#coords').textContent.split('/')[2]) === 22.5)
  const coords = () => page.locator('#coords').evaluate(el => el.textContent.split('/').map(Number))
  await page.keyboard.down('w')
  try {
    await page.waitForFunction(() => Number(document.querySelector('#coords').textContent.split('/')[2]) < 21.6)
    await page.waitForTimeout(400)
  } finally { await page.keyboard.up('w') }
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.pointerLockElement)
  const stopped = await coords()
  assert.ok(stopped[2] >= 21 && stopped[2] < 21.6,`closed collision: ${stopped}`)
  await panel.getByText('Open door').click()
  await wait('Open · 9/9 clear · Intake 5 · Locked')
  await panel.getByText('Close door').click()
  await wait('Clear doorway first')
  await page.keyboard.down('w')
  try {
    await page.waitForFunction(() => Number(document.querySelector('#coords').textContent.split('/')[2]) < 10.5)
  } finally { await page.keyboard.up('w') }
  const inside = await coords()
  assert.equal(inside[1],3)
  console.log('Walk', stopped, '→', inside)
  await panel.getByText('Start sorting').tap()
  await wait('Sorting')
  await panel.getByText('Close door').click()
  await wait('Closed · 0/9 clear · Intake 0 · Idle')
  await wait('Iron 1 · Gold 2 · Diamond 1 · Overflow 1')
  console.log('Combined',await panel.innerText())
  await panel.getByText('Reset circuit').tap()
  await wait('Closed · 0/9 clear · Intake 5 · Locked')
  await wait('Iron 0 · Gold 0 · Diamond 0 · Overflow 0')
  assert.deepEqual(errors,[])
} finally {
  console.log('CPU / fallback warnings', [...warnings])
  await run.close()
}
