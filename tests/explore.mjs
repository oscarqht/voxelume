import { chromium } from 'playwright'
import { preview } from './site.mjs'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const site = await preview()
const errors = []
const desktop = new URL('../outputs/Voxelume.html', import.meta.url).href
async function open(width, height, touch = false, vr = false) {
  const p = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
  p.setDefaultTimeout(9000)
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message.slice(0, 300))
  })
  p.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text().slice(0, 400))
      console.error(errors.at(-1))
    }
  })
  if (vr) {
    const emulator = await readFile('node_modules/iwer/build/iwer.min.js', 'utf8')
    await p.addInitScript({
      content:
        emulator +
        `\nwindow.device=new IWER.XRDevice(IWER.metaQuest3);device.stereoEnabled=true;device.installRuntime({forceInstall:true});`,
    })
  }
  await p.goto(vr ? site.url + '/?viewer' : desktop)
  await p.locator('#walk').waitFor()
  return p
}
const position = (p) => p.locator('#coords').evaluate((el) => el.textContent.split('/').map(Number))
const moved = (p, axis, target, dir = 1) =>
  p.waitForFunction(
    ([i, t, d]) => d * (Number(document.querySelector('#coords').textContent.split('/')[i]) - t) > 0,
    [axis, target, dir],
  )
try {
  const p = await open(1366, 800)
  await p.click('#vr')
  await p.getByText(/No immersive headset/).waitFor()
  await p.click('#close-vr')
  await p.click('#walk')
  // Jump and respawn assertions below use the grounded spawn, not the airborne Orbit pose.
  await p.keyboard.press('r')
  await p.waitForTimeout(500)
  const start = await position(p)
  await p.screenshot({ path: 'outputs/walk.png' })
  await p.click('#export-model')
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('#save')])
  const image = await readFile(await download.path())
  assert.equal(image.readUInt32BE(16), 1366)
  assert.ok(image.length > 100000)
  await p.keyboard.press('?')
  await p.keyboard.press('f')
  assert.equal(await p.getAttribute('#walk', 'aria-pressed'), 'true')
  await p.click('#close')
  await p.click('#lock')
  await p.waitForFunction(() => document.pointerLockElement === document.querySelector('#stage'))
  await p.locator('#lock').waitFor({ state: 'hidden' })
  await p.evaluate(() => document.exitPointerLock())
  await p.locator('#lock').waitFor({ state: 'visible' })
  assert.ok(await p.evaluate(() => !document.pointerLockElement))
  await p.keyboard.down('w')
  await moved(p, 2, start[2] - 0.4, -1)
  await p.keyboard.up('w')
  await p.keyboard.press('Space')
  await moved(p, 1, start[1] + 0.3)
  await p.keyboard.press('f')
  await p.locator('#fly[aria-pressed=true]').waitFor()
  await p.keyboard.down('Space')
  await moved(p, 1, start[1] + 3)
  await p.keyboard.up('Space')
  await p.keyboard.down('q')
  await moved(p, 1, start[1] + 2, -1)
  await p.keyboard.up('q')
  await p.keyboard.down('Shift')
  await moved(p, 1, start[1] + 1, -1)
  await p.keyboard.up('Shift')
  for (const mode of ['walk', 'fly']) {
    await p.keyboard.press('Space')
    await p.keyboard.press('Space')
    await p.locator(`#${mode}[aria-pressed=true]`).waitFor()
  }
  await p.keyboard.press('r')
  await p.waitForTimeout(180)
  assert.deepEqual(await position(p), start)
  await p.mouse.move(400, 380)
  await p.mouse.down()
  await p.mouse.move(850, 380)
  await p.mouse.up()
  await p.keyboard.down('w')
  await moved(p, 0, start[0] + 0.3)
  await p.keyboard.up('w')
  await p.keyboard.press('Escape')
  assert.ok(await p.isVisible('nav'))
  assert.ok(await p.isVisible('aside'))
  await p.close()
  console.log('Keyboard walk, jump, flight, mouse look, respawn, VR fallback and orbit restore OK')
  const phone = await open(390, 844, true)
  await phone.tap('#walk')
  await phone.tap('#respawn')
  await phone.waitForTimeout(350)
  await phone.screenshot({ path: 'outputs/walk-mobile.png' })
  const cdp = await phone.context().newCDPSession(phone)
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  const stick = await phone.locator('#stick').boundingBox()
  const left = { x: stick.x + 56, y: stick.y + 18, id: 1 }
  await touch('touchStart', left)
  await moved(phone, 2, start[2] - 0.3, -1)
  await touch('touchStart', left, { x: 175, y: 350, id: 2 })
  await touch('touchMove', left, { x: 365, y: 350, id: 2 })
  await moved(phone, 0, start[0] + 0.2)
  await touch('touchEnd')
  await phone.tap('#fly')
  for (const [selector, dir] of [
    ['#up', 1],
    ['#down', -1],
  ]) {
    const b = await phone.locator(selector).boundingBox(),
      pos = await position(phone)
    await touch('touchStart', { x: b.x + 29, y: b.y + 29, id: 3 })
    await moved(phone, 1, pos[1] + dir * 0.4, dir)
    await touch('touchEnd')
  }
  await phone.waitForTimeout(200)
  const stopped = await position(phone)
  await phone.waitForTimeout(250)
  assert.deepEqual(await position(phone), stopped)
  await phone.tap('#overview')
  await phone.close()
  console.log('Mobile joystick + simultaneous look, ascend/descend and release OK')
  const vr = await open(960, 640, false, true)
  await vr.click('#vr')
  await vr.click('#start-vr')
  try {
    await vr.waitForSelector('#vr[aria-label="Exit VR"]', { state: 'attached' })
    await vr.waitForTimeout(500)
    await vr.screenshot({ path: 'outputs/vr-emulated.png' })
    const views = await vr.evaluate(async () => {
      const session = device.activeSession,
        ref = await session.requestReferenceSpace('local-floor')
      return new Promise((resolve) =>
        session.requestAnimationFrame((_, frame) =>
          resolve(frame.getViewerPose(ref).views.map((view) => view.eye)),
        ),
      )
    })
    assert.deepEqual(views, ['left', 'right'])
    await vr.evaluate(() => {
      device.position.x += 0.25
    })
    await moved(vr, 0, start[0] + 0.1)
    await vr.evaluate(() => {
      device.position.x -= 0.25
      device.controllers.left.updateAxis('thumbstick', 'y-axis', -1)
    })
    await moved(vr, 2, start[2] - 0.3, -1)
    await vr.evaluate(() => {
      device.controllers.left.updateAxis('thumbstick', 'y-axis', 0)
      device.controllers.right.updateButtonValue('trigger', 1)
    })
    await vr.waitForSelector('#fly[aria-pressed=true]', { state: 'attached' })
    await vr.evaluate(() => {
      device.controllers.right.updateButtonValue('trigger', 0)
      device.controllers.right.updateAxis('thumbstick', 'y-axis', -1)
    })
    await moved(vr, 1, start[1] + 0.5)
    await vr.evaluate(() => {
      device.controllers.right.updateAxis('thumbstick', 'y-axis', 0)
      device.controllers.right.updateAxis('thumbstick', 'x-axis', 1)
      device.controllers.left.updateAxis('thumbstick', 'y-axis', -1)
    })
    await moved(vr, 0, start[0] + 0.3)
    await vr.evaluate(() => device.activeSession.end())
    await vr.locator('#overview:enabled').waitFor()
    await vr.click('#overview')
    await vr.locator('nav').waitFor()
    console.log('Quest 3 emulator: WebXR entry, walk, fly toggle, lift, snap turn and session exit OK')
  } catch (err) {
    console.log(
      await vr.evaluate(() => [
        document.querySelector('#vr-status').textContent,
        document.querySelector('#coords').textContent,
        window.device?.activeSession?.visibilityState,
      ]),
    )
    throw err
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await site.close()
}
