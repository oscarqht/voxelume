import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { build } from 'vite'

// Expose live cameras only in this in-memory test bundle, never in the shipped viewer.
const result = await build({
  logLevel: 'error',
  build: { write: false },
  plugins: [{
    name: 'navigation-probe',
    transform(code, id) {
      if (id.endsWith('/src/viewer.ts')) return code.replace('scene.add(explore.rig)', `
        scene.add(explore.rig)
        window.probe = { explore, camera, scale: () => orbitScale }
      `)
    },
  }],
})
const script = result.output.find(item => item.isEntry).code
const html = await readFile('outputs/Voxelume.html', 'utf8')
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.on('pageerror', e => console.error(e.message))
  const url = 'http://localhost/voxelume-navigation'
  await page.route(url, route => route.fulfill({
    contentType: 'text/html',
    body: html.replace(/<script type="module">[\s\S]*?<\/script>/,
      () => `<script type="module">${script.replaceAll('</script', '<\\/script')}</script>`),
  }))
  await page.goto(url)
  await page.locator('#walk').waitFor({ timeout: 8000 })
  const screenshots = !process.env.MOUSE_LOOK_ARTIFACTS
  if (screenshots) await mkdir('outputs/navigation', { recursive: true })
  // Advance the actual render loop one frame at a time for first-frame comparisons.
  await page.evaluate(async () => {
    const queue = []
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = cb => queue.push(cb)
    await new Promise(resolve => raf(() => raf(resolve)))
    window.frameStep = () => queue.splice(0).forEach(cb => cb(performance.now()))
  })
  const shot = mode => screenshots && page.screenshot({ path: `outputs/navigation/${mode}.png` })
  await shot('orbit')
  for (const mode of ['walk', 'fly']) {
    const pose = await page.evaluate(mode => {
      const { explore, camera, scale } = window.probe
      const sample = (cam, unit) => ({
        eye: cam.getWorldPosition(cam.position.clone()).divideScalar(unit).toArray(),
        direction: cam.getWorldDirection(cam.position.clone()).toArray(),
      })
      const before = sample(camera, scale())
      document.getElementById(mode).click()
      window.frameStep()
      return { before, after: sample(explore.camera, 1) }
    }, mode)
    console.log(mode, 'centred block coordinates', JSON.stringify(pose))
    for (const key of ['eye', 'direction'])
      pose.before[key].forEach((v, i) => assert.ok(Math.abs(v - pose.after[key][i]) < 1e-10))
    await shot(mode)
    const button = await page.locator(`#${mode}`).boundingBox()
    await page.click(`#${mode}`)
    await page.getByText('Mouse locked · Esc to release').waitFor({ timeout: 9000 })
    const direction = () => page.evaluate(() => {
      window.frameStep()
      const { camera } = window.probe.explore
      return camera.getWorldDirection(camera.position.clone()).toArray()
    })
    const x = button.x + button.width / 2, y = button.y + button.height / 2
    const before = await direction()
    await page.mouse.move(x - 100, y)
    const horizontal = await direction()
    assert.ok(Math.hypot(horizontal[0] - before[0], horizontal[2] - before[2]) > 0.1, `${mode} yaw`)
    assert.ok(Math.abs(horizontal[1] - before[1]) < 1e-10)
    await page.mouse.move(x - 100, y + 80)
    const vertical = await direction()
    assert.ok(Math.abs(vertical[1] - horizontal[1]) > 0.05, `${mode} pitch`)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.pointerLockElement, null, { polling: 50, timeout: 9000 })
    console.log(`${mode}: locked mouse movement changes camera yaw and pitch independently`)
    const speeds = await page.evaluate(() => {
      const { explore } = window.probe
      const send = (code, type = 'keydown', repeat = false, time = 100) => {
        const event = new KeyboardEvent(type, { code, repeat, bubbles: true })
        Object.defineProperty(event, 'timeStamp', { value: time })
        document.body.dispatchEvent(event)
      }
      const up = code => send(code, 'keyup')
      const blur = () => window.dispatchEvent(new Event('blur'))
      const speed = () => {
        const { x, z } = explore.pos
        explore.update(0.05)
        return +((Math.hypot(explore.pos.x - x, explore.pos.z - z)) / 0.05).toFixed(6)
      }
      const rows = []
      for (const key of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) {
        blur()
        send(key)
        const normal = speed()
        send(key, 'keydown', true)
        const repeat = speed()
        up(key)
        send(key, 'keydown', false, 400)
        const boost = speed()
        up(key)
        const released = speed()
        send(key)
        up(key)
        send(key, 'keydown', false, 401)
        const late = speed()
        blur()
        send(key)
        const refocused = speed()
        rows.push({ key, normal, repeat, boost, released, late, refocused })
      }
      blur()
      send('KeyW'); up('KeyW'); send('KeyW'); send('KeyD')
      const diagonal = speed()
      up('KeyW')
      const remaining = speed()
      up('KeyD'); send('KeyD')
      blur()
      const stopped = speed()
      send('KeyA'); up('KeyA'); send('KeyA'); send('KeyS'); up('KeyS')
      send('KeyF'); up('KeyA'); send('KeyS')
      const modeCleared = !explore.input.boost
      blur()
      document.getElementById('overview').click()
      window.frameStep()
      return { rows, diagonal, remaining, stopped, modeCleared }
    })
    console.log(mode, 'blocks/sec', JSON.stringify(speeds))
    const normal = mode === 'walk' ? 4.3 : 6
    for (const { key, ...row } of speeds.rows)
      assert.deepEqual(row, { normal, repeat: normal, boost: normal * 5, released: 0, late: normal, refocused: normal }, key)
    assert.equal(speeds.diagonal, normal * 5)
    assert.equal(speeds.remaining, normal)
    assert.equal(speeds.stopped, 0)
    assert.ok(speeds.modeCleared)
  }
} finally {
  await browser.close()
}
