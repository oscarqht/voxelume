import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { preview } from './site.mjs'

const storage = await mkdtemp(join(tmpdir(), 'voxelume-drafts-'))
process.env.VOXELUME_BUILD_DIR = storage
const site = await preview()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
page.setDefaultTimeout(10000)
const calls = []
try {
  const id = crypto.randomUUID()
  const url = site.url + '/api/models'
  assert.ok((await page.request.post(url, { data: { id, action: 'create', name: 'Draft' } })).ok())
  const size = [1024, 8, 8]
  const sections = ['Stone deck', 'Gold railings']
  let fail = true
  await page.route('**/api/generate', route => {
    const instruction = route.request().postDataJSON().messages[0].content
    const section = Number(instruction.match(/Generate ONLY section (\d+)/)?.[1] ?? 0)
    calls.push(section)
    if (fail && section === 2) return route.fulfill({ json: { error: 'Provider unavailable' } })
    const result = section ? { size, section, page: 1, more: false, summary: sections[section - 1],
      ops: [['fill', section === 1 ? 'stone' : 'gold_block', 0, section, 0, 1023, section, 2]] }
      : { size, sections, design: 'Stone bridge with gold rails' }
    return route.fulfill({ json: { content: JSON.stringify(result) } })
  })
  await page.goto(site.url + '/?model=' + id)
  const request = 'Build a 1024-block bridge with a stone deck and gold rails'
  await page.fill('#prompt', request)
  await page.click('#send')
  await page.waitForSelector('#draft-continue:enabled')
  assert.match(await page.innerText('#recovery'), /Saved in this browser/)
  await page.reload()
  await page.waitForSelector('#draft-download[href]')
  assert.equal(await page.inputValue('#prompt'), request)
  fail = false
  const before = calls.length
  await page.route('**/api/models', route => route.abort(), { times: 1 })
  await page.click('#draft-continue')
  await page.getByText('Retry save', { exact: true }).waitFor()
  assert.deepEqual(calls.slice(before), [2])
  await page.reload()
  await page.click('#draft-continue')
  await page.waitForSelector('#recovery', { state: 'hidden' })
  const saved = await (await page.request.get(url + '?id=' + id)).json()
  assert.equal(saved.plan.ops.length, 2)
  assert.equal(saved.turns.length, 1)
  assert.deepEqual(calls.slice(before), [2])
  await page.route('**/api/generate', route => route.fulfill({ json: { error: 'Unavailable' } }))
  await page.fill('#prompt', 'Add flowers')
  await page.click('#send')
  await page.waitForSelector('#draft-discard:enabled')
  await page.reload()
  await page.waitForSelector('#draft-discard:enabled')
  assert.equal(await page.inputValue('#prompt'), 'Add flowers')
  assert.equal(await page.isVisible('#draft-download'), false)
  await page.click('#draft-discard')
  await page.waitForSelector('#send:enabled')
  await page.reload()
  await page.waitForSelector('#send:enabled')
  assert.equal(await page.isVisible('#recovery'), false)
  assert.equal(await page.inputValue('#prompt'), '')
  console.log('PASS: reload, section resume, save-only retry, discard')
} catch (error) {
  console.error(calls, await page.locator('#feedback,#recovery p').allTextContents())
  throw error
} finally {
  await browser.close()
  await site.close()
  await rm(storage, { recursive: true, force: true })
}
