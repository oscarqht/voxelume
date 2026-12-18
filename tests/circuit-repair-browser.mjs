import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { switchboard } from '../src/designs.ts'
import { preview } from './site.mjs'

const storage = await mkdtemp(join(tmpdir(), 'voxelume-repair-'))
process.env.VOXELUME_BUILD_DIR = storage
const site = await preview()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  const calls = []
  const door = switchboard(true)
  const patch = x => ({ size: door.size, ops: [['fill', 'obsidian', x, 1, 2, x, 1, 2]] })
  await page.route('**/api/generate', route => {
    calls.push(route.request().postDataJSON().messages.at(-1).content[0].text)
    if (calls.length === 7) return route.fulfill({
      contentType: 'application/x-ndjson',
      body: JSON.stringify(patch(7)) + '\n' + JSON.stringify({ error: 'Interrupted' }) + '\n',
    })
    const plan = calls.length === 6 ? { size: door.size, ops: [['fill', 'air', 7, 1, 2, 7, 1, 2]] }
      : calls.length === 2 ? patch(8) : patch(7)
    return route.fulfill({ json: { content: JSON.stringify(plan) } })
  })
  await page.goto(site.url)
  await page.waitForSelector('#save:enabled')
  await page.click('#ai-toggle')
  const submit = async text => {
    await page.fill('#prompt', text)
    await page.click('#send')
    await page.waitForSelector('#send:enabled')
  }
  const initial = await page.textContent('#count')
  await submit('Build a retractable floor')
  assert.equal(await page.textContent('#count'), '0 blocks')
  assert.equal(await page.isDisabled('#save'), true)
  await page.click('#ai-close')
  assert.equal(await page.textContent('#count'), initial)
  await page.click('#ai-toggle')
  await submit('Piston door with a lever')
  assert.equal(calls.length, 0)
  const download = () => page.getAttribute('#schem', 'href')
  const first = await download()
  await submit('Add obsidian trim')
  assert.equal(calls.length, 2)
  assert.match(calls[1], /blocked by obsidian at \(7, 1, 2\)/)
  assert.ok(calls[1].includes(JSON.stringify(patch(7).ops)))
  const repaired = await download()
  assert.ok(repaired && repaired !== first)
  const history = await page.textContent('#history')
  await submit('Add another piece of trim')
  assert.equal(calls.length, 5)
  assert.match(await page.textContent('#feedback'), /after 2 automatic repairs/)
  assert.equal(await page.textContent('#history'), history)
  assert.equal(await download(), repaired)
  await page.click('#draft-view')
  await page.waitForFunction(() => document.querySelector('#name').textContent === 'Unfinished draft')
  assert.equal(await download(), repaired)
  const [draft] = await Promise.all([page.waitForEvent('download'), page.click('#draft-download')])
  assert.equal(draft.suggestedFilename(), 'Voxelume-unfinished.schem')
  assert.equal(await draft.failure(), null)
  await page.click('#draft-continue')
  await page.waitForSelector('#send:enabled')
  assert.match(calls[5], /Continue this unfinished plan/)
  assert.ok(calls[5].includes(JSON.stringify(patch(7).ops[0])))
  assert.equal(await page.isVisible('#recovery'), false)
  assert.notEqual(await page.textContent('#history'), history)
  await page.click('#restart')
  await page.fill('#prompt', 'Build a small cabin')
  const countOnSend = await page.evaluate(() => {
    document.querySelector('#send').click()
    return document.querySelector('#count').textContent
  })
  assert.equal(countOnSend, '0 blocks')
  await page.waitForSelector('#send:enabled')
  await page.waitForFunction(() => document.querySelector('#name').textContent === 'Unfinished draft')
  assert.equal(await download(), null)
  assert.equal(await page.textContent('#history'), '')
  await page.click('#draft-discard')
  assert.equal(await page.isVisible('#recovery'), false)
  console.log('PASS: unfinished download, continuation, interrupted initial build and discard')
  console.log('PASS: keyword-free refinement repaired; retry cap preserves history and download.')
} finally {
  await browser.close()
  await site.close()
  await rm(storage, { recursive: true, force: true })
}
