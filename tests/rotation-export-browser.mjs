import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { preview } from './site.mjs'

const out = resolve(process.env.ROTATION_OUTPUT ?? 'outputs/rotation-export')
const offlineFile = pathToFileURL(resolve(process.env.ROTATION_OFFLINE ?? 'outputs/Voxelume.html')).href
const storage = await mkdtemp(join(tmpdir(), 'voxelume-export-test-'))
process.env.VOXELUME_BUILD_DIR = storage
await mkdir(out, { recursive: true })
const site = await preview()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const viewport = { width: 1200, height: 900 }
const status = '#export-panel [role=status]'
const format = f => `#export-panel [value=${f}]`
const screenshot = (page, name) => page.screenshot({ path: join(out, name + '.png') })
const launch = async (context, offline) => {
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  await page.goto(offline ? offlineFile : site.url + '/?viewer=1')
  await page.waitForSelector('#export-model:enabled')
  return page
}
const drag = async (page, x, y, button, dx, dy) => {
  await page.mouse.move(x, y)
  await page.mouse.down({ button })
  await page.mouse.move(x + dx, y + dy, { steps: 10 })
  await page.mouse.up({ button })
}
const download = async (page, button, file) => {
  const [item] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click(button)])
  assert.equal(await item.failure(), null)
  const name = `${file}.${item.suggestedFilename().split('.').at(-1)}`
  await item.saveAs(join(out, name))
  return name
}
async function checkGif(name, live) {
  const path = join(out, name)
  const { pages, loop, delay, width, pageHeight } = await sharp(path, { animated: true }).metadata()
  assert.equal(pages, 80)
  assert.equal(loop, 0)
  assert.deepEqual(delay, Array(80).fill(50))
  assert.ok(Math.max(width, pageHeight) <= 480)
  const rgb = await sharp(path, { animated: true }).removeAlpha().raw().toBuffer()
  const stride = width * pageHeight * 3
  const delta = (a, b) => {
    let sum = 0
    for (let i = 0; i < stride; i++) sum += Math.abs(rgb[a * stride + i] - rgb[b * stride + i])
    return sum / stride
  }
  const reference = await sharp(live).resize(width, pageHeight, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  const fromLive = frame => reference.reduce((sum, pixel, i) => sum + Math.abs(pixel - rgb[frame * stride + i]), 0) / stride
  const first = fromLive(0), other = fromLive(20)
  assert.ok(first < 12 && first < other * .6, `first frame ${first} vs quarter turn ${other}`)
  console.log(`${name}: first frame RGB difference from live scene ${first.toFixed(2)} vs quarter turn ${other.toFixed(2)}`)
  assert.ok(delta(0, 20) > 3, 'quarter turn differs visibly')
  const seam = delta(79, 0)
  const adjacent = (delta(78, 79) + delta(0, 1)) / 2
  assert.ok(seam > 0.1 && seam < adjacent * 2.5, `seam ${seam} vs adjacent ${adjacent}`)
  console.log(`${name}: ${width}×${pageHeight}, ${pages} frames, 50 ms each, repeats; decoded seam ${seam.toFixed(2)} vs adjacent ${adjacent.toFixed(2)}`)
}
async function playback(page, gif, video, live, duration = 4, size = [1280, 720]) {
  const data = async (name, mime) => `data:${mime};base64,${(await readFile(join(out, name))).toString('base64')}`
  const gifData = await data(gif, 'image/gif'), videoData = await data(video, video.endsWith('.mp4') ? 'video/mp4' : 'video/webm')
  await page.goto('about:blank')
  await page.setContent(`<style>body{margin:0;padding:56px;background:#14202a;color:#fff;font:20px system-ui}main{display:flex;gap:28px}img,video{width:480px;border-radius:10px}</style>
    <h1>Voxelume · Looping rotation</h1><main><section><h2>GIF · repeats automatically</h2><img alt="Animated rotation" src="${gifData}"></section>
    <section><h2>${video.endsWith('.mp4') ? 'MP4' : 'WebM'} · player loop enabled</h2><video src="${videoData}" muted loop controls></video></section></main>`)
  assert.ok(await page.locator('img').evaluate(img => img.complete && img.naturalWidth > 0))
  if (live) {
    const opening = await page.locator('video').evaluate(async video => {
      video.pause()
      if (video.readyState < 2) await new Promise(resolve => video.addEventListener('loadeddata', resolve, { once: true }))
      video.currentTime = 0
      if (video.seeking) await new Promise(resolve => video.addEventListener('seeked', resolve, { once: true }))
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      canvas.getContext('2d').drawImage(video, 0, 0)
      return canvas.toDataURL().split(',')[1]
    })
    const image = sharp(Buffer.from(opening, 'base64'))
    const { width, height } = await image.metadata()
    const source = await sharp(live).metadata()
    const scale = Math.min(width / source.width, height / source.height)
    const w = Math.round(source.width * scale), h = Math.round(source.height * scale)
    const reference = await sharp(live).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer()
    const rgb = await image.extract({ left: Math.floor((width - w) / 2), top: Math.floor((height - h) / 2), width: w, height: h }).removeAlpha().raw().toBuffer()
    const first = reference.reduce((sum, pixel, i) => sum + Math.abs(pixel - rgb[i]), 0) / rgb.length
    assert.ok(first < 14, `video frame starts near the live auto-rotating view: ${first}`)
    console.log(`${video}: first frame RGB difference from pre-click live scene ${first.toFixed(2)}`)
  }
  const result = await page.locator('video').evaluate(async (video) => {
    await video.play()
    let previous = 0, wraps = 0
    const deadline = performance.now() + 8500
    while (performance.now() < deadline && wraps === 0) {
      await new Promise(resolve => setTimeout(resolve, 30))
      if (video.currentTime < previous) wraps++
      previous = video.currentTime
    }
    return { wraps, duration: video.duration, width: video.videoWidth, height: video.videoHeight }
  })
  assert.equal(result.wraps, 1)
  assert.deepEqual([result.width, result.height], size)
  assert.ok(Math.abs(result.duration - duration) < .06)
  console.log(`${video}: browser decoded ${result.width}×${result.height}, duration ${result.duration}s, player loop wrapped`)
}
try {
  for (const offline of [false, true]) {
    const kind = offline ? 'offline' : 'hosted'
    const context = await browser.newContext({
      viewport, offline, ...(offline ? {} : { recordVideo: { dir: 'node_modules/.rotation-recordings', size: viewport } }),
    })
    const page = await launch(context, offline)
    const recording = page.video()
    const uploads = [], errors = []
    page.on('request', r => { if (r.method() !== 'GET') uploads.push(r.method()) })
    page.on('pageerror', e => errors.push(String(e)))
    assert.match(await page.innerText('#name'), /Sakura Cottage/i)
    await drag(page, 640, 490, 'left', 68, 32)
    await drag(page, 640, 490, 'right', 25, 17)
    await page.mouse.wheel(0, -120)
    await page.waitForTimeout(450)
    const nav = () => page.locator('#gizmo button').first().evaluate(button => parseFloat(button.style.getPropertyValue('--angle')))
    const live = await page.locator('#stage').screenshot({ style: 'header, #stage ~ * { visibility: hidden !important; }' })
    const initial = await nav()
    await page.click('#export-model')
    await page.click(format('gif'))
    if (!offline) await screenshot(page, '01-gif-choice')
    const pendingGif = download(page, '#export-file', kind + '-rotation-gif')
    await page.waitForSelector('#rotation-progress:visible')
    assert.equal(await page.isDisabled('#export-file'), true)
    if (!offline) await screenshot(page, '02-rendering')
    const gif = await pendingGif
    assert.match(await page.innerText(status), /Download started.*\.gif/)
    if (!offline) await screenshot(page, '03-complete')
    assert.ok(Math.abs(await nav() - initial) < .002, 'stationary pose did not change beyond damping tolerance')
    assert.equal(await page.getAttribute('#spin', 'aria-pressed'), 'false')
    await checkGif(gif, live)
    await page.selectOption('#rotation-path', 'figure-eight')
    await page.selectOption('#rotation-length', '2')
    assert.deepEqual(await page.locator('#rotation-size option').evaluateAll(opts => opts.map(o => o.value)), ['320', '480', '720'])
    assert.ok(await page.isHidden('#rotation-video-resolution'))
    await page.selectOption('#rotation-size', '320')
    await page.selectOption('#rotation-fps', '25')
    await screenshot(page, `${kind}-loop-settings`)
    const figureEight = await download(page, '#export-file', `${kind}-figure-eight`)
    const settings = await sharp(join(out, figureEight), { animated: true }).metadata()
    assert.equal(Math.max(settings.width, settings.pageHeight), 320)
    assert.equal(settings.pages, 50)
    assert.equal(settings.loop, 0)
    assert.deepEqual(settings.delay, Array(50).fill(40))
    console.log(`${figureEight}: 320 px, 50 frames at 40 ms, 2s, repeats`)

    await page.getByRole('button', { name: 'Close export' }).click()
    await page.click('#spin')
    await page.click('#export-model')
    await page.click(format('video'))
    await page.waitForSelector('#export-file:enabled')
    await page.selectOption('#rotation-path', 'sway')
    await page.selectOption('#rotation-length', '6')
    assert.ok(await page.isHidden('#rotation-size'))
    assert.deepEqual(await page.locator('#rotation-video-resolution option').allTextContents(), ['720p', '1080p', '4K'])
    assert.equal(await page.inputValue('#rotation-video-resolution'), '720')
    await screenshot(page, `${kind}-video-presets`)
    await page.selectOption('#rotation-fps', '10')
    await page.waitForSelector('#export-file:enabled')
    const spinning = await page.locator('#stage').screenshot({
      style: 'header, #stage ~ *, #export-panel, #export-panel::backdrop { visibility: hidden !important; }',
    })
    const video = await download(page, '#export-file', kind + '-sway')
    assert.equal(await page.getAttribute('#spin', 'aria-pressed'), 'true')
    const before = await nav()
    await page.waitForTimeout(400)
    assert.notEqual(await nav(), before)
    const highRes = []
    await page.selectOption('#rotation-length', '2')
    for (const [height, width, label] of [[1080, 1920, '1080p'], [2160, 3840, '4k']]) {
      await page.selectOption('#rotation-video-resolution', String(height))
      await page.waitForSelector('#export-file:enabled')
      highRes.push([await download(page, '#export-file', `${kind}-${label}`), [width, height]])
    }
    assert.deepEqual(uploads, [])
    assert.deepEqual(errors, [])
    if (!offline) {
      await page.getByRole('button', { name: 'Close export' }).click()
      await page.click('#spin')
      await page.click('#export-model')
      await page.click(format('glb'))
      assert.match(await download(page, '#export-file', 'existing-3d'), /\.glb$/)
      assert.match(await download(page, '#save', 'existing-view'), /\.png$/)
      await page.click('#export-model')
      await page.click(format('gif'))
      await page.click('#export-file')
      await page.click('#rotation-cancel')
      await page.waitForFunction(s => document.querySelector(s).textContent.includes('cancelled'), status)
      await page.waitForSelector('#export-file:enabled')
      let staleDownloads = 0
      const stale = () => staleDownloads++
      page.on('download', stale)
      await page.click('#export-file')
      await page.waitForSelector('#rotation-progress:visible')
      await page.setInputFiles('#picker', {
        name: 'Replacement.schem', mimeType: 'application/octet-stream', buffer: await readFile('public/Sakura Cottage.schem'),
      })
      await page.waitForFunction(() => document.querySelector('#name').textContent === 'Replacement.schem')
      await page.waitForSelector('#export-panel:not([open])', { state: 'attached' })
      await page.waitForSelector('#export-model:enabled')
      assert.equal(staleDownloads, 0)
      page.off('download', stale)
      console.log('Hosted: replacing the loaded model cancelled capture without a stale download')
      await page.click('#walk')
      await page.click('#export-model')
      assert.equal(await page.isDisabled('#export-file'), true)
      assert.match(await page.innerText('#rotation-note'), /Switch to Orbit/)
      await screenshot(page, '04-orbit-required')
      console.log('Hosted: cancellation released controls; Walk blocks rotation; legacy GLB and PNG downloaded')
    }
    await playback(page, gif, video, spinning, 6)
    for (const [file, size] of highRes) await playback(page, gif, file, undefined, 2, size)
    await context.close()
    if (recording) await recording.saveAs(join(out, 'export-flow.webm'))
    console.log(`${kind}: non-default orbit, idle camera unchanged, live auto-rotate continued, no uploads or page errors`)
  }
  const noEncoder = await browser.newContext({ viewport })
  await noEncoder.addInitScript(() => { Object.defineProperty(window, 'VideoEncoder', { value: undefined }) })
  const page = await launch(noEncoder, false)
  await page.click('#export-model')
  await page.click(format('video'))
  assert.match(await page.innerText('#rotation-video-format'), /supported video encoder/)
  assert.equal(await page.isDisabled('#export-file'), true)
  await screenshot(page, '05-encoder-required')
  await page.click(format('gif'))
  assert.equal(await page.isEnabled('#export-file'), true)
  console.log('No encoder: Video blocked with explanation; GIF remains available')
  await noEncoder.close()
  const fallback = await browser.newContext({ viewport })
  await fallback.addInitScript(() => {
    const probe = VideoEncoder.isConfigSupported.bind(VideoEncoder)
    VideoEncoder.isConfigSupported = config => config.codec.startsWith('avc')
      ? Promise.resolve({ config, supported: false }) : probe(config)
  })
  const fallbackPage = await launch(fallback, false)
  await fallbackPage.click('#export-model')
  await fallbackPage.click(format('video'))
  await fallbackPage.waitForSelector('#export-file:enabled')
  assert.match(await fallbackPage.innerText('#rotation-video-format'), /WebM fallback/)
  const webm = await download(fallbackPage, '#export-file', 'fallback-rotation-video')
  assert.match(webm, /\.webm$/)
  await fallbackPage.evaluate(() => {
    VideoEncoder.prototype.encode = () => { throw Error('Test encoder failure') }
  })
  await fallbackPage.click('#export-file')
  await fallbackPage.waitForSelector(`${status}[data-error]`)
  assert.match(await fallbackPage.innerText(status), /Test encoder failure/)
  assert.equal(await fallbackPage.isEnabled('#export-file'), true)
  await screenshot(fallbackPage, '06-encoding-error-test')
  console.log('Forced encoder failure: error announced and export controls recovered')
  await playback(fallbackPage, 'hosted-rotation-gif.gif', webm)
  await fallback.close()
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  await site.close()
  await rm(storage, { recursive: true, force: true })
}
