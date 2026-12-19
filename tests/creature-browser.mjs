// Run after build:offline. Serve the built client entirely via Playwright routes.
import { chromium } from 'playwright'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { species } from '../src/creatures.ts'
const dir = 'outputs/creatures/'
await mkdir(dir, { recursive: true })
const types = [4, 10, 11, 2, 3, 7, 0, 1, 5, 6, 8, 9].map((i) => species[i])
const plan = {
  size: [14, 6, 10],
  ops: [
    ['fill', 'grass_block', 0, 0, 0, 13, 0, 9],
    ['fill', 'stone_bricks', 0, 1, 0, 13, 1, 0],
    ...[0, 6, 13].map((x) => ['fill', 'oak_log', x, 1, 0, x, 4, 0]),
    ['fill', 'dark_oak_planks', 0, 5, 0, 13, 5, 0],
  ],
  creatures: types.map((type, i) => ({ type, x: 1.5 + 2 * (i % 6), y: 1, z: i < 6 ? 3.5 : 7.5, yaw: -30 })),
}
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
  args: ['--enable-unsafe-swiftshader'],
})
const rows = [],
  errors = []
let calls = 0
async function mock(route) {
  const req = route.request(),
    url = new URL(req.url()),
    path = decodeURIComponent(url.pathname)
  if (path === '/api/generate') {
    const messages = req.postDataJSON().messages
    assert.ok(messages[0].content.includes('iron_golem'))
    if (calls++) assert.ok(messages.at(-1).content[0].text.includes('"yaw":45'))
    const result = calls === 1 ? plan : { size: plan.size, ops: [['fill', 'gold_block', 0, 5, 0, 0, 5, 0]] }
    return route.fulfill({ json: { content: JSON.stringify(result) } })
  }
  if (path === '/api/builds') {
    if (req.method() === 'POST') {
      const data = req.postDataJSON(),
        built = await compile(data.plan)
      rows.unshift({ ...data, ...built, size: built.plan.size, created: Date.now() })
      return route.fulfill({ json: { ok: true } })
    }
    const row = rows.find((r) => r.id === url.searchParams.get('id'))
    switch (url.searchParams.get('part')) {
      case 'image':
        return route.fulfill({ body: Buffer.from(row.image, 'base64'), contentType: 'image/jpeg' })
      case 'file':
        return route.fulfill({
          body: Buffer.from(await row.file.arrayBuffer()),
          contentType: 'application/octet-stream',
        })
      case 'plan':
        return route.fulfill({ json: row.plan })
      default:
        return route.fulfill({ json: rows })
    }
  }
  if (path === '/' || path.startsWith('/assets/') || path === '/Sakura Cottage.schem' || path === '/mark.svg')
    return route.fulfill({ path: 'dist' + (path === '/' ? '/index.html' : path) })
  return route.fulfill({ status: 404 })
}
async function pageFor(mobile) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 }
  const page = await browser.newPage({
    viewport,
    hasTouch: mobile,
    ...(!mobile ? { recordVideo: { dir: 'node_modules/.cache/creature-recordings', size: viewport } } : {}),
  })
  page.setDefaultTimeout(35000)
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message.slice(0, 180))
  })
  await page.route('**/*', mock)
  await page.goto('https://voxelume.test/')
  await page.waitForSelector('#creatures')
  return page
}
try {
  const p = await pageFor(false),
    pause = () => p.waitForTimeout(600)
  const shot = async (name) => {
    await pause()
    await p.screenshot({ path: dir + name + '.png' })
  }
  const button = (name) => p.locator('.creature-editor').getByRole('button', { name, exact: true })
  const choice = p.getByLabel('Selected creature', { exact: true })
  await p.click('#ai-toggle')
  await p.fill('#prompt', 'Build a garden with a timber gate and all twelve creature types facing southeast.')
  await pause()
  await p.click('#send')
  await p.waitForSelector('#download-schem')
  await p.waitForSelector('#send:enabled')
  await shot('gallery')
  console.log('Generated', rows[0]?.plan.creatures.length, 'creatures, mocked provider and library')
  await p.click('#creatures')
  await p.getByLabel('Creature type').selectOption('pig')
  await button('Add').click()
  await shot('placement')
  const box = await p.locator('#stage').boundingBox()
  const place = async (x, y) => {
    await p.mouse.click(box.x + box.width * x, box.y + box.height * y)
    await pause()
    console.log(await p.locator('.creature-editor small').innerText())
  }
  await place(0.4, 0.55)
  assert.equal(await choice.inputValue(), '12')
  await button('Move').click()
  await pause()
  await place(0.46, 0.6)
  await button('Rotate 45°').click()
  await shot('editing')
  await button('Save version').click()
  await p.getByText('Version saved.').waitFor()
  assert.equal(rows[0].plan.creatures.at(-1).yaw, 45)
  const [dl] = await Promise.all([p.waitForEvent('download'), button('Download .schem').click()])
  await dl.saveAs(dir + 'garden.schem')
  const grid = await decode(new Blob([await readFile(dir + 'garden.schem')]))
  const poses = grid.creatures.map(({ source, ...c }) => c)
  assert.deepEqual(poses, rows[0].plan.creatures)
  await writeFile(
    dir + 'roundtrip.json',
    JSON.stringify({ saved: rows[0].plan.creatures, reimported: poses }, null, 2),
  )
  await button('Remove').click()
  await pause()
  assert.equal(await choice.locator('option').count(), 13)
  await p.click('#creatures')
  await pause()
  await p.close()
  await p.video().saveAs(dir + 'workflow.webm')
  console.log('Placement, move, rotation, save, download, reimport and removal passed')
  const reopened = await pageFor(false)
  await reopened.click('#saved-builds')
  await reopened.getByRole('button', { name: 'Open', exact: true }).click()
  await reopened.waitForSelector('dialog[open]', { state: 'hidden' })
  await reopened.fill('#prompt', 'Make the left lintel gold. Keep everything else.')
  await reopened.click('#send')
  await reopened.waitForSelector('#send:enabled')
  assert.equal(calls, 2)
  assert.equal(rows.length, 3)
  assert.deepEqual(rows[0].plan.creatures, poses)
  const [png] = await Promise.all([reopened.waitForEvent('download'), reopened.click('#save')])
  await png.saveAs(dir + 'capture.png')
  await reopened.close()
  console.log('Reopened saved version, mocked unrelated refinement preserved all 13 poses, PNG downloaded')
  const m = await pageFor(true)
  await m.setInputFiles('#picker', dir + 'garden.schem')
  await m.getByText('garden.schem', { exact: true }).first().waitFor()
  await m.tap('#creatures')
  await m.getByLabel('Selected creature', { exact: true }).selectOption('12')
  await m.getByText('Rotate 45°').tap()
  await m.waitForTimeout(400)
  await m.screenshot({ path: dir + 'mobile.png' })
  await m.getByText('Add', { exact: true }).tap()
  await m.screenshot({ path: dir + 'mobile-placement.png' })
  await m.touchscreen.tap(195, 465)
  assert.equal(await m.getByLabel('Selected creature', { exact: true }).inputValue(), '13')
  console.log('Touch selection, rotation and placement passed')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
