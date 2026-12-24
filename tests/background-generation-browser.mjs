import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { preview } from './site.mjs'
import { fixtureProvider, summary, until } from './job-provider.mjs'

const out = process.env.VOXELUME_QA_DIR || 'outputs/background-generation'
await mkdir(out, { recursive: true })
const scratch = await mkdtemp(join(tmpdir(), 'voxelume-browser-jobs-'))
process.env.VOXELUME_BUILD_DIR = scratch
const browser = await chromium.launch({ executablePath: process.env.VOXELUME_BROWSER_EXECUTABLE, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const fixture = await fixtureProvider(async call => {
  if (call.instruction.startsWith('Choose a replacement')) await sleep(1600)
})
const site = await preview()
const context = await browser.newContext({ viewport: { width: 1280, height: 800 },
  recordVideo: { dir: scratch, size: { width: 1280, height: 800 } } })
const errors = []
const api = `${site.url}/api/models`
const model = async name => {
  const id = crypto.randomUUID()
  const response = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'create', id, name }) })
  assert.equal(response.status, 200)
  return id
}
const current = async id => (await (await fetch(`${api}/job?id=${id}`)).json()).job
const tab = async () => {
  const page = await context.newPage()
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
  page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()) })
  return page
}
const open = (page, id) => page.goto(`${site.url}/?model=${id}&startWithAI=1`)
const text = (page, selector, regex) => page.waitForFunction(([sel, source]) =>
  new RegExp(source).test(document.querySelector(sel)?.textContent ?? ''), [selector, regex.source], { timeout: 12000 })
const clickBuild = async (page, prompt) => {
  await page.locator('#prompt').fill(prompt, { timeout: 12000 })
  await page.locator('#send').click({ timeout: 12000 })
}
const capture = (page, name) => page.screenshot({ path: join(out, name + '.png') })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
try {
  const id = await model('Sandstone Arch'), first = await tab()
  // Hold the initial status response briefly to capture the real loading state.
  let release
  const gate = new Promise(resolve => { release = resolve })
  await first.route(url => url.pathname === '/api/models/job' && url.searchParams.has('stream'), async route => {
    await gate
    await route.continue()
  })
  await open(first, id)
  await first.locator('#build-progress.checking').waitFor({ timeout: 12000 })
  await capture(first, 'loading')
  release()
  await clickBuild(first, 'Build an ornate sandstone arch with copper trim')
  const run = await until(() => fixture.calls[0])
  await text(first, '#build-reply', /sandstone arch/)
  await text(first, '#count', /Preview/)
  await sleep(1100)
  const before = await current(id)
  assert.equal(before.preview.plan.ops.length, 3)
  const firstVideo = first.video()
  await first.close()
  assert.equal(context.pages().length, 0)
  run.advance()
  const whileClosed = await until(async () => {
    const job = await current(id)
    return job.preview?.plan.ops.length === 4 && job
  })
  assert.equal(whileClosed.id, before.id)
  assert.ok(whileClosed.seq > before.seq)
  assert.equal(whileClosed.status, 'running')
  console.log('Closed all model tabs; server advanced the same running job from 3 to 4 operations.')
  const returned = await tab()
  await open(returned, id)
  await text(returned, '#build-reply', /sandstone arch/)
  await text(returned, '#build-detail', /4 operations/)
  await text(returned, '#count', /Preview/)
  await capture(returned, 'catch-up')
  const secondTab = await tab()
  await open(secondTab, id)
  await text(secondTab, '#build-detail', /4 operations/)
  const competing = await fetch(`${api}/job`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'start', id, rev: 1, text: 'Competing submission', references: [] }) })
  assert.deepEqual(await competing.json(), { id: before.id, attached: true })
  assert.equal(fixture.calls.length, 1)
  await secondTab.close()
  await sleep(1300)
  const returnedVideo = returned.video()
  await returned.close()
  assert.equal(context.pages().length, 0)
  run.finish()
  await until(async () => (await current(id)).status === 'completed')
  const saved = await (await fetch(`${api}?id=${id}`)).json()
  assert.equal(saved.versions.length, 1)
  assert.equal(saved.turns.length, 1)
  assert.equal(saved.active, before.id)
  const complete = await tab()
  await open(complete, id)
  await text(complete, '#history', new RegExp(summary))
  await text(complete, '#save-note', /Saved to shared library/)
  await complete.locator('#schem').waitFor({ timeout: 12000 })
  await capture(complete, 'completed')
  assert.equal(await complete.locator('#history p').count(), 2)
  await sleep(1400)
  const completeVideo = complete.video()
  await complete.close()
  console.log('Completed with no tabs open. Reopening showed one saved version, the schematic and one turn.')
  const failure = await tab(), failedId = await model('Provider outage fixture')
  await open(failure, failedId)
  await clickBuild(failure, 'Simulate a provider outage')
  await text(failure, '#feedback', /Provider 503/)
  await failure.locator('#job-retry:enabled').waitFor({ timeout: 12000 })
  await capture(failure, 'failed')
  await failure.close()
  console.log('Provider failure showed an enabled Retry build action, not a spinner.')
  const recovery = await tab(), arch = await model('Copper Arch')
  const request = 'Build a multi-stage sandstone arch with copper trim'
  await open(recovery, arch)
  await clickBuild(recovery, request)
  await text(recovery, '#feedback', /503/)
  await text(recovery, '#count', /Preview/)
  await sleep(1200)
  await capture(recovery, 'retained')
  await recovery.reload()
  await recovery.click('#ai-toggle')
  await text(recovery, '#count', /Preview/)
  await recovery.locator('#job-discard:enabled').waitFor({ timeout: 12000 })
  assert.equal(await recovery.inputValue('#prompt'), request)
  await sleep(1200)
  await capture(recovery, 'reloaded')
  await recovery.click('#job-retry')
  await text(recovery, '#build-stage', /Replacing unsupported/)
  assert.match(await recovery.textContent('#count'), /Preview/)
  await capture(recovery, 'repair')
  await text(recovery, '#save-note', /Saved to shared library/)
  await sleep(1600)
  await capture(recovery, 'saved')
  assert.equal((await current(arch)).status, 'completed')
  assert.equal(fixture.calls.filter(c => c.instruction.includes('ONLY section 1')).length, 1)
  assert.equal(fixture.calls.filter(c => c.instruction.includes('ONLY section 2')).length, 2)
  assert.equal(fixture.calls.filter(c => c.instruction.startsWith('Choose a replacement')).length, 1)
  const video = recovery.video()
  await recovery.close()
  await video.saveAs(join(out, 'recovery.webm'))
  console.log('Reload retained the failed draft. Foundation requested once, crown twice, one material repair, then saved.')
  const edit = await tab()
  await open(edit, arch)
  await text(edit, '#save-note', /Saved to shared library/)
  const savedCount = await edit.textContent('#count')
  await clickBuild(edit, 'Add a gold detail')
  await text(edit, '#count', /Preview/)
  await edit.click('#cancel')
  await text(edit, '#feedback', /Cancelled/)
  assert.match(await edit.textContent('#count'), /Preview/)
  edit.once('dialog', dialog => dialog.accept())
  await edit.click('#job-discard')
  await edit.locator('#send:enabled').waitFor({ timeout: 12000 })
  assert.equal(await edit.textContent('#count'), savedCount)
  assert.equal(await current(arch), null)
  assert.equal((await (await fetch(`${api}?id=${arch}`)).json()).versions.length, 1)
  await edit.close()
  console.log('Cancel retained the edit preview. Confirmed Discard restored the saved model and kept its one version.')
  assert.deepEqual(errors, [])
  if (process.env.VOXELUME_RECORD_CLIPS) {
    await firstVideo.saveAs(join(out, '01-start.webm'))
    await returnedVideo.saveAs(join(out, '02-caught-up.webm'))
    await completeVideo.saveAs(join(out, '03-completed.webm'))
  }
} finally {
  await browser.close()
  await site.close()
  await fixture.close()
  await rm(scratch, { force: true, recursive: true })
}
