import { chromium } from 'playwright'
import { preview } from './site.mjs'
import { mkdir, readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { write, Int16, Int32 } from 'nbtify'

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const site = await preview()
const errors = []
const desktop = new URL('../outputs/Voxelume.html', import.meta.url).href
const web = site.url + '/?viewer'
const artifacts = process.env.MOUSE_LOOK_ARTIFACTS
async function open(width, height, touch = false, vr = false, url = vr ? web : desktop, record = false) {
  const viewport = { width, height }
  const p = await browser.newPage({
    viewport,
    hasTouch: touch,
    isMobile: touch,
    recordVideo: record ? { dir: artifacts, size: viewport } : undefined,
  })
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
  await p.goto(url)
  await p.locator('#walk').waitFor()
  return p
}
const position = (p) => p.locator('#coords').evaluate((el) => el.textContent.split('/').map(Number))
const moved = (p, axis, target, dir = 1) =>
  p.waitForFunction(
    ([i, t, d]) => d * (Number(document.querySelector('#coords').textContent.split('/')[i]) - t) > 0,
    [axis, target, dir],
  )
const lockState = (p, locked) => p.waitForFunction(
  (expected) => (document.pointerLockElement === document.querySelector('#stage')) === expected,
  locked,
)
const selected = (p, mode) => p.locator(`#${mode}[aria-pressed=true]`).waitFor()
const ledge = new Int8Array(7 * 7 * 2)
ledge.fill(1, 0, 49)
ledge.fill(1, 49 + 3 * 7, 49 + 4 * 7)
const jumpFixture = await write({
  Width: new Int16(7),
  Height: new Int16(2),
  Length: new Int16(7),
  Version: new Int32(2),
  Palette: { 'minecraft:air': new Int32(0), 'minecraft:stone': new Int32(1) },
  BlockData: ledge,
}, { rootName: 'Schematic', compression: 'gzip' })

try {
  if (artifacts) await mkdir(artifacts, { recursive: true })
  for (const [label, url] of [['web', web], ['offline', desktop]]) {
    const record = !!artifacts && label === 'web'
    const page = await open(1280, 720, false, false, url, record)
    for (const mode of ['walk', 'fly']) {
      const button = await page.locator(`#${mode}`).boundingBox()
      await page.click(`#${mode}`)
      await lockState(page, true)
      await selected(page, mode)
      await page.getByText('Mouse locked · Esc to release').waitFor()
      await page.keyboard.press('r')
      if (record && mode === 'fly') {
        const [, height] = await position(page)
        await page.keyboard.down('e')
        await moved(page, 1, height + 5)
        await page.keyboard.up('e')
      }
      const dx = mode === 'walk' ? -100 : 90
      await page.mouse.move(button.x + button.width / 2 + dx, button.y + button.height / 2 + 55, { steps: 10 })
      if (record) {
        await page.waitForTimeout(800)
        await page.screenshot({ path: `${artifacts}/${mode}.png` })
      }
      await page.keyboard.press('Escape')
      await lockState(page, false)
      await selected(page, mode)
      await page.locator('#lock').waitFor()
      if (record) await page.waitForTimeout(850)
    }
    // Keyboard mode changes keep the current capture state.
    await page.keyboard.press('f')
    await selected(page, 'walk')
    await lockState(page, false)
    await page.click('#lock')
    await lockState(page, true)
    await page.keyboard.press('f')
    await selected(page, 'fly')
    await lockState(page, true)
    for (const mode of ['walk', 'fly']) {
      await page.keyboard.press('Space')
      await page.keyboard.press('Space')
      await selected(page, mode)
      await lockState(page, true)
    }
    await page.locator('#overview').press('Enter')
    await lockState(page, false)
    await page.locator('nav').waitFor()
    await page.setInputFiles('#picker', { name: 'Auto jump.schem', mimeType: 'application/octet-stream', buffer: Buffer.from(jumpFixture) })
    await page.waitForFunction(() => document.querySelector('#count').textContent === '56 blocks')
    await page.click('#walk')
    await selected(page, 'walk')
    await page.keyboard.press('r')
    await page.keyboard.down('w')
    try {
      await moved(page, 1, 2.1)
      await moved(page, 2, 4, -1)
    } finally {
      await page.keyboard.up('w')
    }
    console.log(`${label}: Walk auto-jumps onto a one-block ledge with movement input alone`)
    await page.close()
    if (record) {
      await page.video().saveAs(`${artifacts}/mouse-look.webm`)
      await page.video().delete()
    }
    console.log(`${label}: Walk and Fly auto-lock, Esc keeps mode, manual recapture, keyboard toggles and Orbit release OK`)
  }

  const p = await open(1366, 800)
  await p.click('#vr')
  await p.getByText(/No immersive headset/).waitFor()
  await p.click('#close-vr')
  // Older browsers report denial through an event and return no Promise.
  await p.locator('#stage').evaluate((stage) => {
    stage.requestPointerLock = () => {
      setTimeout(() => document.dispatchEvent(new Event('pointerlockerror')))
    }
  })
  await p.click('#walk')
  await p.getByText('Mouse lock unavailable · drag to look').waitFor()
  await lockState(p, false)
  // Jump and respawn assertions below use the grounded spawn, not the airborne Orbit pose.
  await p.keyboard.press('r')
  await p.waitForTimeout(500)
  const start = await position(p)
  await p.screenshot({ path: 'outputs/walk.png' })
  if (artifacts) await p.screenshot({ path: `${artifacts}/drag-fallback.png` })
  await p.click('#export-model')
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('#save')])
  const image = await readFile(await download.path())
  assert.equal(image.readUInt32BE(16), 1366)
  assert.ok(image.length > 100000)
  await p.keyboard.press('?')
  await p.keyboard.press('f')
  assert.equal(await p.getAttribute('#walk', 'aria-pressed'), 'true')
  await p.click('#close')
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
    await lockState(p, false)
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
  await p.click('#overview')
  assert.ok(await p.isVisible('nav'))
  assert.ok(await p.isVisible('aside'))
  await p.locator('#stage').evaluate((stage) => {
    stage.requestPointerLock = () => Promise.reject(new DOMException('Denied'))
  })
  await p.click('#fly')
  await selected(p, 'fly')
  await p.getByText('Mouse lock unavailable · drag to look').waitFor()
  await lockState(p, false)
  await p.locator('#stage').evaluate((stage) => delete stage.requestPointerLock)
  await p.click('#lock')
  await lockState(p, true)
  await p.close()
  console.log('Pointer-lock denial hint and drag-to-look fallback, keyboard movement, jump, flight and respawn OK')
  const phone = await open(390, 844, true)
  await phone.tap('#walk')
  await lockState(phone, false)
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
  await lockState(phone, false)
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
  await vr.click('#walk')
  await lockState(vr, true)
  await vr.keyboard.press('r')
  await vr.locator('#vr').press('Enter')
  await vr.locator('#start-vr').waitFor()
  await lockState(vr, true)
  await vr.locator('#start-vr').press('Enter')
  try {
    await vr.waitForSelector('#vr[aria-label="Exit VR"]', { state: 'attached' })
    await lockState(vr, false)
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
    console.log('Quest 3 emulator: WebXR entry releases mouse, walk, fly toggle, lift, snap turn and session exit OK')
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
} catch (err) {
  process.exitCode = 1
  throw err
} finally {
  await browser.close()
  await site.close()
}
