// Run against a production build with Playwright WebKit installed.
import { webkit } from 'playwright'
import { preview } from './site.mjs'
import { decode } from '../src/schematic.ts'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { test } from 'node:test'

test('panel and header downloads finish repeatedly without a save picker', { timeout: 45000 }, async t => {
  const site = await preview()
  t.after(() => site.close())
  const browser = await webkit.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  let seed = 42
  const random = () => (seed = seed * 16807 % 2147483647) % 95
  const ops = Array.from({ length: 445 }, () => {
    const x = random(), y = random(), z = random()
    return ['fill', 'stone', x, y, z, x + 3, y + 3, z + 3]
  })
  await page.route('**/api/generate', route => route.fulfill({ json: {
    content: JSON.stringify({ size: [100, 100, 100], ops }),
  } }))
  await page.goto(site.url)
  await page.click('#ai-toggle')
  await page.fill('#prompt', 'Stone room')
  await page.click('#send')
  await page.waitForSelector('#schem')
  assert.equal(await page.locator('#schem').evaluate(a => a.protocol), 'data:')
  const count = Number((await page.innerText('#count')).replace(/\D/g, ''))
  let first
  for (const selector of ['#schem', '#download-schem', '#download-schem']) {
    const pending = page.waitForEvent('download')
    await page.click(selector)
    const download = await pending
    assert.equal(await download.failure(), null)
    assert.equal(download.suggestedFilename(), 'Voxelume.schem')
    const bytes = await readFile(await download.path())
    assert.equal((await decode(new Blob([bytes]))).count, count)
    if (first) assert.deepEqual(bytes, first)
    first = bytes
    console.log(selector, bytes.length, 'bytes complete')
  }
})
