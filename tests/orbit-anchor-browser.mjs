import assert from 'node:assert/strict'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { build } from 'vite'
import { preview } from './site.mjs'

const artifact = process.argv[2] ?? 'outputs/Voxelume.html'
const deliver = process.env.ANCHOR_ARTIFACTS
const html = await readFile(artifact, 'utf8')
const { output } = await build({ logLevel: 'error', build: { write: false }, plugins: [{
  name: 'orbit-anchor-probe', enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/src/viewer.ts')) return
    // Camera/mesh inspection in the test bundle only, as in navigation.mjs.
    return code.replace('scene.add(explore.rig)', `scene.add(explore.rig)
      window.anchorProbe = { camera, controls, model, explore, captureRotation, T }`)
      .replace('const orbit = orbitCapture(camera, controls.target, path)',
        'const orbit = orbitCapture(camera, controls.target, path); window.anchorProbe.captureCamera = orbit.camera')
  },
}] })
const code = output.find(x => x.isEntry).code
assert.match(code, /anchorProbe/)
const pageError = []
const fileURL = pathToFileURL(resolve(artifact)).href
if (deliver) await mkdir(deliver, { recursive: true })
const { launchBrowser } = await import(process.env.ALPHA_BRO_BROWSER_LAUNCHER)
const { context, close } = await launchBrowser(chromium, { webgl: true,
  mode: deliver ? 'full' : 'quick', context: { viewport: { width: 1120, height: 760 }, hasTouch: true,
    ...(deliver && { reducedMotion: 'no-preference', recordVideo: { dir: deliver, size: { width: 1120, height: 760 } } }) },
})
let site, videoPath
try {
  const page = await context.newPage()
  videoPath = await page.video()?.path()
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => pageError.push(e.message))
  page.on('console', e => { if (/software|swiftshader|WebGL.*warning/i.test(e.text())) console.log('Browser:', e.text()) })
  await page.route('https://orbit-anchor.test/', route => route.fulfill({ contentType: 'text/html',
    body: html.replace(/<script type="module">[\s\S]*?<\/script>/, () =>
      `<script type="module">${code.replaceAll('</script', '<\\/script')}</script>`),
  }))
  async function ready(url) {
    await page.goto(url)
    await page.locator('#export-model:enabled').waitFor()
  }
  if (!deliver) {
    site = await preview()
    for (const url of [site.url + '/?viewer', fileURL]) {
      await ready(url)
      assert.equal(await page.locator('#name').textContent(), 'Sakura Cottage.schem')
      const gl = await page.locator('#stage').evaluate(canvas => {
        const gl = canvas.getContext('webgl2'), debug = gl?.getExtension('WEBGL_debug_renderer_info')
        return gl && gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
      })
      assert.ok(gl)
      console.log(`PASS ${url === fileURL ? 'offline file' : 'production web viewer'} loaded sample; renderer=${gl}`)
    }
  }
  if (!deliver) await page.addInitScript({ content: await readFile('node_modules/iwer/build/iwer.min.js', 'utf8') +
    '\nwindow.device = new IWER.XRDevice(IWER.metaQuest3); device.stereoEnabled = true; device.installRuntime({ forceInstall: true });' })
  await ready('https://orbit-anchor.test/')
  if (deliver) await page.evaluate(() => {
    // Demo-only cursor to make the double-clicks and drag paths visible in the video.
    const dot = document.createElement('div')
    dot.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;width:14px;height:14px;border-radius:50%;border:2px solid white;background:#1368c9;box-shadow:0 0 0 1px #183a61;translate:-50% -50%;visibility:hidden'
    document.body.append(dot)
    document.addEventListener('pointermove', e => Object.assign(dot.style, { left: `${e.clientX}px`, top: `${e.clientY}px`, visibility: 'visible' }))
    document.addEventListener('pointerdown', () => { dot.style.background = '#eb8526'; dot.style.scale = '1.45' })
    document.addEventListener('pointerup', () => { dot.style.background = '#1368c9'; dot.style.scale = '1' })
  })
  const pose = () => page.evaluate(() => {
    const { camera, controls } = window.anchorProbe
    return { eye: camera.position.toArray(), q: camera.quaternion.toArray(),
      anchor: camera.anchor?.toArray(), target: controls.target.toArray() }
  })
  const point = (side, exclude, blank = false) => page.evaluate(({ side, exclude, blank }) => {
    const { camera, model, T } = window.anchorProbe
    const stage = document.querySelector('#stage'), r = stage.getBoundingClientRect()
    const ray = new T.Raycaster(), ndc = new T.Vector2()
    camera.updateMatrixWorld()
    model.updateWorldMatrix(true, true)
    for (let sy = .38; sy < .76; sy += .045) for (let i = 0; i < 19; i++) {
      const sx = side === 'left' ? .23 + i * .02 : .69 - i * .02
      const x = Math.round(r.left + r.width * sx), y = Math.round(r.top + r.height * sy)
      if (document.elementFromPoint(x, y) !== stage) continue
      ray.setFromCamera(ndc.set(2 * (x - r.left) / r.width - 1, 1 - 2 * (y - r.top) / r.height), camera)
      const hit = ray.intersectObjects(model.children.filter(o => !o.userData.beam))[0]
      if (blank && !hit) return { x, y }
      if (!blank && hit && (!exclude || hit.point.distanceTo(new T.Vector3(...exclude)) > 8)) return { x, y, world: hit.point.toArray() }
    }
    throw Error('No distinct surface point')
  }, { side, exclude, blank })
  const project = world => page.evaluate(world => {
    const { camera, T } = window.anchorProbe
    camera.updateMatrixWorld()
    return new T.Vector3(...world).project(camera).toArray().slice(0, 2)
  }, world)
  const settle = () => page.evaluate(() => { for (let i = 0; i < 110; i++) window.anchorProbe.controls.update(0) })
  const distance = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
  const near = (a, b, epsilon = 1e-6) => assert.ok(distance(a, b) < epsilon, `${a} ≠ ${b}`)
  const wait = (ms = 300) => page.waitForTimeout(ms)
  const shot = name => deliver && page.screenshot({ path: `${deliver}/${name}.png` })
  const drag = async (p, dx, dy, button = 'left') => {
    await page.mouse.move(p.x, p.y)
    await page.mouse.down({ button })
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(p.x + dx * i / 10, p.y + dy * i / 10)
      if (deliver) await wait(65)
    }
    await page.mouse.up({ button })
  }
  const doubleClick = p => page.mouse.dblclick(p.x, p.y, { delay: 50 })
  if (!deliver) {
    const p = await point('left'), before = await pose()
    await page.mouse.click(p.x, p.y)
    assert.deepEqual((await pose()).anchor, before.anchor)
    near((await pose()).eye, before.eye)
    await wait(550)
    console.log('PASS single mouse click does not set a pivot or move the camera')
  }
  await shot('before')
  let selected
  for (const [side, dx, dy] of [['left', 92, 24], ['right', -105, -22]]) {
    await settle()
    const p = await point(side, selected?.world), before = await pose()
    await doubleClick(p)
    await wait(deliver ? 750 : 120)
    const picked = await pose()
    near(picked.anchor, p.world)
    assert.ok(distance(picked.eye, before.eye) > 1)
    near(picked.q, before.q)
    const screen = await project(p.world), radius = distance(picked.eye, p.world)
    near(screen, [0, 0])
    await shot(`centered-${side}`)
    await drag(p, dx, dy)
    await wait(deliver ? 1000 : 350)
    const rotated = await pose()
    assert.ok(distance(rotated.eye, picked.eye) > 1)
    assert.ok(Math.abs(distance(rotated.eye, p.world) - radius) < 1e-6)
    const error = distance(screen, await project(p.world))
    assert.ok(error < 1e-6)
    near(rotated.target, p.world)
    console.log(`PASS ${side} off-center surface ${p.world.map(x => x.toFixed(2))}; centered without changing heading, orbit radius ${radius.toFixed(2)}, NDC drift ${error.toExponential(2)}`)
    selected = p
    await shot(`after-${side}`)
  }
  if (!deliver) {
    const stillSelected = async () => near((await pose()).anchor, selected.world)
    const blank = await point('left', undefined, true)
    await doubleClick(blank)
    await stillSelected()
    const p = await point('left')
    await drag(p, 56, 15, 'right')
    await wait()
    await stillSelected()
    near((await pose()).target, selected.world)
    await page.mouse.move(p.x, p.y)
    await page.mouse.wheel(0, -120)
    await wait()
    await stillSelected()
    await page.locator('#pan').click()
    await doubleClick(p)
    await stillSelected()
    await page.locator('#orbit').click()
    console.log('PASS blank double-click, right-button pan, Pan mode double-click and wheel zoom preserve selected world point')

    await settle()
    const tap = await point('right', selected.world)
    await page.touchscreen.tap(tap.x, tap.y)
    await stillSelected()
    await page.touchscreen.tap(tap.x, tap.y)
    near((await pose()).anchor, tap.world)
    near(await project(tap.world), [0, 0])
    selected = tap
    const cdp = await context.newCDPSession(page)
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    const fingers = [{ x: tap.x, y: tap.y, id: 1 }, { x: tap.x + 40, y: tap.y, id: 2 }]
    await touch('touchStart', fingers)
    await touch('touchMove', [{ ...fingers[0], x: tap.x - 25 }, { ...fingers[1], x: tap.x + 65 }])
    await touch('touchEnd', [])
    await stillSelected()
    console.log('PASS double-tap selects and centers; single tap and two-finger pinch do not')

    await settle()
    await page.locator('#spin').click()
    const spinStart = await pose(), spinScreen = await project(selected.world)
    await wait(950)
    const spinEnd = await pose()
    assert.ok(distance(spinStart.eye, spinEnd.eye) > .1)
    near(spinScreen, await project(selected.world))
    await page.locator('#spin').click()
    const capture = await page.evaluate(() => {
      const { captureRotation, camera, controls } = window.anchorProbe
      const start = camera.position.clone(), q = camera.quaternion.clone(), fixed = camera.anchor.clone()
      const sequence = captureRotation('circle', [320, 216], false)
      const output = window.anchorProbe.captureCamera
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.canvas.width = 320
      ctx.canvas.height = 216
      sequence.frame(0, ctx)
      output.updateMatrixWorld()
      const first = fixed.clone().project(output)
      const seam = output.position.distanceTo(start) + 1 - Math.abs(output.quaternion.dot(q))
      sequence.frame(.25, ctx)
      output.updateMatrixWorld()
      const drift = first.distanceTo(fixed.clone().project(output))
      const moved = output.position.distanceTo(start)
      sequence.close()
      return { drift, seam, moved, target: controls.target.toArray() }
    })
    near(capture.target, selected.world)
    assert.ok(capture.drift < 1e-6 && capture.seam < 1e-6 && capture.moved > 1)
    console.log('PASS auto-rotate and looping capture follow the selected point; export starts at current pose')

    await page.locator('#creatures').click()
    await page.locator('.creature-editor').waitFor()
    const edit = await point('left', selected.world)
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page.mouse.click(edit.x, edit.y)
    await stillSelected()
    await page.getByRole('button', { name: 'Close creatures' }).click()
    console.log('PASS creature placement gestures do not change the Orbit anchor')

    for (const mode of ['walk', 'fly']) {
      await page.locator(`#${mode}`).click()
      await page.waitForFunction(mode => window.anchorProbe.explore.mode === mode, mode)
      await doubleClick(edit)
      await stillSelected()
      await page.locator('#overview').press('Enter')
      await page.waitForFunction(() => window.anchorProbe.explore.mode === 'orbit')
    }
    console.log('PASS Walk and Fly activate and ignore Orbit selection; return preserves anchor')
    await page.locator('#vr').press('Enter')
    await page.locator('#start-vr').press('Enter')
    await page.waitForFunction(() => window.anchorProbe.explore.presenting)
    const eyes = await page.evaluate(async () => {
      const session = device.activeSession, ref = await session.requestReferenceSpace('local-floor')
      return new Promise(resolve => session.requestAnimationFrame((_, frame) =>
        resolve(frame.getViewerPose(ref).views.map(view => view.eye))))
    })
    assert.deepEqual(eyes, ['left', 'right'])
    await stillSelected()
    await page.evaluate(() => device.activeSession.end())
    await page.waitForFunction(() => !window.anchorProbe.explore.presenting)
    if (await page.locator('#overview').isVisible()) await page.locator('#overview').press('Enter')
    await page.waitForFunction(() => window.anchorProbe.explore.mode === 'orbit')
    console.log('PASS emulated Quest 3 stereo session starts and ends without replacing the anchor')

    await page.locator('#fit').click()
    assert.equal((await pose()).anchor, undefined)
    await wait(500) // Let the layout settle after returning from XR.
    const fit = await pose(), q = await point('right')
    await doubleClick(q)
    near((await pose()).anchor, q.world)
    await page.locator('#fit').click()
    await wait(350)
    const refit = await pose()
    near(refit.q, fit.q)
    assert.ok(distance(refit.target, fit.target) < 1 && distance(refit.eye, fit.eye) < 1)
    await doubleClick(q)
    near((await pose()).anchor, q.world)
    await page.locator('#views > button').click()
    await page.locator('#angles').getByRole('button', { name: 'Front', exact: true }).click()
    assert.equal((await pose()).anchor, undefined)
    const next = await point('left')
    await doubleClick(next)
    assert.ok((await pose()).anchor)
    await page.locator('#picker').setInputFiles('outputs/Cottage.schem')
    await page.waitForFunction(() => document.querySelector('#name').textContent === 'Cottage.schem')
    assert.equal((await pose()).anchor, undefined)
    console.log('PASS fit, preset and replacement model restore ordinary framing')
  }
  assert.deepEqual(pageError, [])
} catch (error) {
  process.exitCode = 1
  console.error(error)
} finally {
  await close()
  await site?.close()
}
if (deliver && !process.exitCode) await copyFile(videoPath, `${deliver}/recording.webm`)
