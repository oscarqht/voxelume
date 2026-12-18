import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'
import { preview } from './site.mjs'
import { compile } from '../src/generation.ts'

if (process.argv[2] === 'serve') {
  const site = await preview()
  process.send(site.url)
  process.on('message', async () => { await site.close(); process.exit(0) })
} else await testLibrary()

async function testLibrary() {
  const storage = await mkdtemp('outputs/.test-library-')
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
  let server, url
  async function start() {
    server = fork(new URL(import.meta.url), ['serve'], { env: { ...process.env, VOXELUME_BUILD_DIR: storage } })
    ;[url] = await once(server, 'message')
    console.log('Production test process', server.pid)
  }
  async function stop() {
    server.send('stop')
    await once(server, 'exit')
    server = null
  }
  const list = async () => (await fetch(url + '/api/builds')).json()
  const hash = bytes => createHash('sha256').update(bytes).digest('hex')
  async function verify() {
    const results = []
    for (const row of await list()) {
      const get = async part => {
        const r = await fetch(`${url}/api/builds?id=${row.id}&part=${part}`)
        assert.equal(r.status, 200)
        return Buffer.from(await r.arrayBuffer())
      }
      const file = await get('file'), image = await get('image'), plan = JSON.parse(await get('plan'))
      assert.deepEqual(file, Buffer.from(await (await compile(plan)).file.arrayBuffer()))
      assert.equal(image.readUInt16BE(), 0xffd8)
      results.push({ ...row, schematic: hash(file), thumbnail: hash(image) })
    }
    return results
  }
  try {
    await start()
    const viewport = { width: 1360, height: 900 }
    const page = await browser.newPage({ viewport, recordVideo: { dir: storage, size: viewport } })
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => console.error(error.message))
    const shot = async name => {
      await page.waitForTimeout(600)
      await page.screenshot({ path: `outputs/saved-${name}.png` })
    }
    const click = text => page.locator('#library').getByText(text, { exact: true }).first().click()
    const gallery = async () => { await page.click('#saved-builds'); await page.waitForSelector('#library article') }
    const base = [
      ['fill','grass_block',0,0,0,20,0,16], ['fill','stone_bricks',2,1,2,18,1,14],
      ['shell','oak_planks',4,2,4,16,7,12], ['fill','glass',5,3,12,15,5,12],
      ['fill','spruce_log',4,2,12,4,7,12], ['fill','spruce_log',16,2,12,16,7,12],
      ...Array.from({ length: 6 }, (_, i) => ['fill','dark_prismarine',3,8+i,3+i,17,8+i,13-i]),
    ]
    const writes = []
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/api/builds')) writes.push(request.postDataJSON().stage)
    })
    let ops = base
    await page.route('**/api/generate', route => route.fulfill({ json: { content: JSON.stringify({ size: [21,17,17], ops }) } }))
    async function generate(text, success = true) {
      await page.fill('#prompt', text)
      await page.click('#send')
      await page.waitForSelector('#send:not(:disabled):visible')
      const note = await page.innerText('#save-note')
      assert.match(note, success ? /Saved to shared/ : /could not be saved/)
    }
    await page.goto(url)
    await page.waitForSelector('#save:enabled')
    await page.click('#saved-builds')
    await page.getByText(/No saved builds yet/).waitFor()
    await shot('empty'); await click('Close')
    await page.click('#ai-toggle')
    await generate('Build a woodland cabin with a steep teal roof')
    await shot('automatic')
    ops = [['fill','stone_bricks',6,8,6,7,15,7], ['fill','sea_lantern',6,16,6,7,16,7]]
    await generate('Add a tall chimney and light it')
    const initial = await list()
    assert.deepEqual(writes, ['Completed', 'Completed'])
    assert.deepEqual(initial.map(v => v.stage), writes)
    assert.equal(initial[0].parent, initial[1].id)
    assert.equal(initial[1].parent, null)
    console.log('After: two generations', writes)
    assert.equal(new Set(initial.map(v => v.iteration)).size, 2)
    // Recreate legacy links on disk, including the first iteration's midpoint.
    for (const row of initial) {
      const draft = { ...row, id: crypto.randomUUID(), stage: 'Intermediate', created: row.created - 1 }
      await mkdir(`${storage}/${draft.id}`)
      await writeFile(`${storage}/${draft.id}/meta.json`, JSON.stringify(draft))
      await writeFile(`${storage}/${row.id}/meta.json`, JSON.stringify({ ...row, parent: draft.id }))
    }
    assert.deepEqual(await list(), initial)
    for (const row of initial) {
      const { parent } = JSON.parse(await readFile(`${storage}/${row.id}/meta.json`))
      assert.equal(JSON.parse(await readFile(`${storage}/${parent}/meta.json`)).stage, 'Intermediate')
    }
    await gallery()
    assert.equal(await page.innerText('.versions'), 'Version history (2)')
    await page.click('.versions')
    assert.equal(await page.locator('#library article').count(), 2)
    assert.doesNotMatch(await page.innerText('#library'), /Intermediate/)
    await shot('history')
    // An older version must export its own bytes, not the latest revision's.
    const older = page.locator('#library article').nth(1)
    const expected = await readFile(`${storage}/${initial[1].id}/build.schem`)
    await page.evaluate(() => { window.showSaveFilePicker = undefined })
    async function checkDownload(control) {
      const [item] = await Promise.all([page.waitForEvent('download'), control.click()])
      assert.equal(await item.failure(), null)
      assert.equal(item.suggestedFilename(), initial[1].name + '.schem')
      assert.deepEqual(await readFile(await item.path()), expected)
    }
    await checkDownload(older.getByText('Download', { exact: true }))
    await older.getByText('Open').click()
    await page.waitForSelector('#library', { state: 'hidden' })
    await shot('reopened')
    await checkDownload(page.locator('#schem'))
    await page.click('#ai-close')
    await checkDownload(page.locator('#download-schem'))
    await page.click('#ai-toggle')
    console.log('History, reopened panel and viewer downloads match the selected saved version')
    ops = [['fill','stone_bricks',8,1,13,12,2,16]]
    await generate('Instead add a stone porch')
    const branch = await list()
    assert.equal(branch[0].parent, initial[1].id)
    assert.deepEqual(branch.slice(1), initial)
    await gallery(); await click('Rename'); await page.fill('#library input', 'Pine Hollow')
    await shot('rename'); await click('Save name'); await shot('renamed')
    const before = await verify()
    await page.evaluate(() => {
      window.showSaveFilePicker = async ({ suggestedName }) =>
        (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true })
    })
    await click('Download')
    await page.getByText('Saved Pine Hollow.schem', { exact: true }).waitFor()
    const savedBytes = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const handle = await root.getFileHandle('Pine Hollow.schem')
      return Array.from(new Uint8Array(await (await handle.getFile()).arrayBuffer()))
    })
    assert.equal(hash(Buffer.from(savedBytes)), before[0].schematic)
    await page.evaluate(() => { window.showSaveFilePicker = undefined })
    const [download] = await Promise.all([page.waitForEvent('download'), click('Download')])
    assert.equal(await download.failure(), null)
    assert.equal(download.suggestedFilename(), 'Pine Hollow.schem')
    assert.equal(before[0].name, 'Pine Hollow')
    assert.equal(hash(await readFile(await download.path())), before[0].schematic)
    assert.equal(new Set(before.map(v => v.thumbnail)).size, 3)
    await page.click('.versions'); await page.locator('#library article').last().getByText('Delete').click()
    await shot('confirm'); await click('Cancel'); await click('Close')
    await page.click('#restart'); ops = [['fill','stone_bricks',4,0,4,15,3,12],['shell','smooth_quartz',6,4,6,13,14,10]]
    await generate('A quartz watchtower'); await gallery(); await shot('gallery')
    assert.equal(await page.locator('#library article').count(), 2)
    await click('Delete'); await click('Confirm delete'); await shot('deleted')
    assert.equal((await list()).length, 3)
    const saved = await verify()
    await page.close(); await page.video().saveAs('outputs/saved-demo.webm')
    await stop(); await start()
    assert.deepEqual(await verify(), saved)
    console.log('Identical files and metadata after restart:', JSON.stringify(saved, null, 2))
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await mobile.goto(url); await mobile.reload(); await mobile.click('#saved-builds')
    await mobile.getByText('Pine Hollow').waitFor()
    assert.ok(await mobile.locator('#library').evaluate(e => e.scrollWidth <= e.clientWidth))
    await mobile.waitForTimeout(500); await mobile.screenshot({ path: 'outputs/saved-mobile.png' })
    await mobile.close()
    console.log('Fresh mobile context, reload, shared rename, download, branching and deletion passed')
    const other = await browser.newPage({ viewport })
    await other.goto(url)
    await other.route('**/api/builds', async route => { await new Promise(r => setTimeout(r, 750)); await route.fulfill({ status: 503 }) })
    await other.click('#saved-builds'); await other.screenshot({ path: 'outputs/saved-loading.png' })
    await other.getByText('Retry loading').waitFor(); await other.screenshot({ path: 'outputs/saved-unavailable.png' })
    await other.keyboard.press('Escape'); await other.click('#ai-toggle')
    await other.route('**/api/generate', route => route.fulfill({ json: { content: JSON.stringify({ size: [21,17,17], ops: base }) } }))
    await other.fill('#prompt', 'A woodland cabin'); await other.click('#send')
    await other.getByText(/could not be saved/).waitFor()
    assert.ok(await other.isVisible('#download-schem'))
    await other.screenshot({ path: 'outputs/saved-failure.png' })
    console.log('Simulated 503: local result and download remain available. PASS')
  } finally {
    await browser.close()
    if (server) await stop()
    await rm(storage, { recursive: true })
  }
}
