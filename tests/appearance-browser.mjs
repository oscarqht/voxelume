import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { zipSync } from 'fflate'
import sharp from 'sharp'
import { importedPlan } from '../src/generator-panel.ts'
import { preview } from './site.mjs'

const out = 'outputs/appearance'
await mkdir(out, { recursive: true })
const root = await mkdtemp(join(tmpdir(), 'appearance-'))
process.env.VOXELUME_BUILD_DIR = root
const site = await preview()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const viewport = { width: 1440, height: 1000 }
const a = crypto.randomUUID(), b = crypto.randomUUID(), original = crypto.randomUUID()
const file = await readFile('outputs/Cottage.schem')
const tile = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#119895' } }).png().toBuffer()
const image = (await sharp(tile).jpeg().toBuffer()).toString('base64')
const buffer = Buffer.from(zipSync(Object.fromEntries(['oak_planks','stone_bricks','smooth_quartz','deepslate_tiles']
  .map(key => [`assets/minecraft/textures/block/${key}.png`, tile]))))
const pack = { name: 'Lagoon.zip', mimeType: 'application/zip', buffer }
async function post(data) {
  const r = await fetch(site.url + '/api/models', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
  assert.equal(r.status, 200, await r.text())
}
const writes = []
function watch(page) {
  page.setDefaultTimeout(12000)
  page.on('pageerror', e => console.error(e.message))
  page.on('request', r => { if (r.method() === 'PUT') writes.push(r.headers()['x-pack']) })
  return page
}
let page = watch(await browser.newPage({ viewport, recordVideo: { dir: root, size: viewport } }))
const video = page.video()
const state = () => page.evaluate(() => [document.querySelector('#time').textContent,
  ...[...document.querySelectorAll('aside > section input')].map(i => i.type === 'range' ? i.value : i.checked),
  document.querySelector('#pack-status').textContent])
async function open(id, version = '') {
  await page.goto(`${site.url}/?model=${id}&version=${version}`)
  await page.waitForSelector('#modes:not([hidden])', { state: 'attached' })
  await page.waitForSelector('aside:not([inert])', { state: 'attached' })
  if (await page.isVisible('#expand')) await page.click('#expand')
  await page.waitForTimeout(500)
}
async function save(action, code = 200) {
  const saved = page.waitForResponse(r => r.request().method() === 'PUT')
  await action()
  assert.equal((await saved).status(), code)
}
async function capture(name) {
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${out}/${name}.png` })
  console.log(name, JSON.stringify(await state()))
}
try {
  for (const [id, name, path] of [[a,'Lagoon Cottage','Cottage'], [b,'Forest Lodge','Builders-Lodge']]) {
    await post({ action: 'import', id, name, version: id === a ? original : crypto.randomUUID(), image,
      file: (await readFile(`outputs/${path}.schem`)).toString('base64') })
  }
  await post({ action: 'save', id: a, rev: 2, version: crypto.randomUUID(), parent: original, image,
    plan: await importedPlan(new File([file], 'Cottage.schem')), turn: { text: 'Test', reply: 'Done', references: [] } })
  await open(a)
  const defaults = await state()
  assert.equal(writes.length, 0)
  await save(() => page.evaluate(() => {
    for (const [id, value] of [['angle', 240], ['elevation', 89], ...Array.from({ length: 30 }, (_,i) => ['exposure', 90+i])]) {
      const el = document.getElementById(id)
      el.value = value
      el.dispatchEvent(new Event('input'))
    }
  }))
  assert.equal(writes.length, 1)
  console.log('PASS missing settings, no initialization write, burst coalesced')
  await save(() => page.locator('#dial').press('PageUp'))
  await save(() => page.click('#clouds'))
  await save(() => page.click('[title="Lavender"]'))
  await save(() => page.setInputFiles('#pack-file', pack))
  await save(() => page.click('#bloom'))
  assert.equal(writes.filter(Boolean).length, 1)
  const configured = await state()
  assert.ok(configured.includes('119'))
  assert.match(configured.at(-1), /replaced/)
  await capture('configured')
  await open(b)
  assert.deepEqual(await state(), defaults)
  await capture('independent')
  await open(a)
  await page.waitForSelector('#pack-reset')
  assert.deepEqual(await state(), configured)
  await capture('restored')
  await page.close()
  await video.saveAs(`${out}/autosave.webm`)
  page = watch(await browser.newPage({ viewport }))
  await open(a, original)
  await page.waitForSelector('#pack-reset')
  assert.deepEqual(await state(), configured)
  assert.equal(writes.length, 6)
  console.log('PASS new context, earlier version, texture restoration, isolation, no duplicate uploads')
  await save(() => page.click('#pack-reset'))
  await open(a)
  assert.deepEqual(await state(), [...configured.slice(0,-1),defaults.at(-1)])
  await save(() => page.setInputFiles('#pack-file', pack))
  await save(() => page.click('#reset'))
  await open(a)
  assert.deepEqual(await state(), defaults)
  await capture('reset')
  console.log('PASS built-in removal and reset survived reopen')
  await page.route('**/*part=appearance', r => r.fulfill({status:503}), { times: 1 })
  await save(() => page.click('#bloom'), 503)
  await page.getByText(/Render changes not saved/).waitFor()
  await open(a)
  assert.deepEqual(await state(), defaults)
  const count = writes.length
  await page.route('**/*part=appearance', r => r.fulfill({status:503}), { times: 1 })
  await open(a)
  await page.getByText(/Could not load render settings/).waitFor()
  await page.click('#clouds')
  await page.waitForTimeout(350)
  assert.equal(writes.length, count)
  console.log('PASS failed saves preserve previous state, failed loads cannot overwrite settings')
  await open(b)
  const gate = Promise.withResolvers()
  await page.route('**/*part=appearance', async route => {
    await gate.promise
    await route.continue()
  }, { times: 1 })
  const started = page.waitForRequest(r => r.method() === 'PUT')
  await page.click('#ao')
  await started
  await page.click('#shadows')
  await page.click('#haze')
  const latest = await state()
  const final = page.waitForResponse(r => r.request().method() === 'PUT' && !JSON.parse(r.request().headers()['x-settings']).haze)
  gate.resolve()
  assert.equal((await final).status(), 200)
  await open(b)
  assert.deepEqual(await state(), latest)
  await open(a)
  assert.deepEqual(await state(), defaults)
  console.log('PASS edits during a delayed save preserve the last value and stay on their own model')
  if (process.env.OFFLINE_HTML) {
    const offline = await browser.newPage({ viewport })
    const requests = []
    offline.on('request', r => { if (/^https?:/.test(r.url())) requests.push(r.url()) })
    await offline.goto(pathToFileURL(process.env.OFFLINE_HTML).href)
    await offline.waitForSelector('#save:enabled', { state: 'attached' })
    await offline.click('#bloom')
    await offline.click('#reset')
    assert.equal(await offline.isChecked('#bloom'), true)
    assert.deepEqual(requests, [])
    console.log('PASS standalone offline viewer loads and resets with zero HTTP requests')
  }
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  await site.close()
  await rm(root, {recursive:true, force:true})
}
