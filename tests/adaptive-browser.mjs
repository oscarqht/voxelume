import { chromium } from 'playwright'
import { preview } from './site.mjs'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { decode } from '../src/schematic.ts'
const storage = await mkdtemp(join(tmpdir(), 'voxelume-huge-'))
process.env.VOXELUME_BUILD_DIR = storage
const out = 'outputs/adaptive/'
await mkdir(out, { recursive: true })
const site = await preview(),
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const viewport = { width: 1440, height: 900 }
const page = await browser.newPage({ viewport, recordVideo: { dir: storage, size: viewport } })
page.setDefaultTimeout(14000)
const size = [1024, 96, 32],
  sections = ['Stone deck and gold edges', 'Stone pillars', 'Copper towers']
const ops = [
  [
    ['fill', 'stone_bricks', 0, 50, 2, 1023, 54, 29],
    ...[2, 29].map((z) => ['fill', 'gold_block', 0, 55, z, 1023, 56, z]),
  ],
  [],
  [],
]
for (let x = 12; x < 1024; x += 64) {
  ops[1].push(['fill', 'stone_bricks', x, 0, 5, x + 9, 49, 26])
  for (const z of [2, 22])
    ops[2].push(
      ['fill', 'cut_copper', x, 55, z, x + 9, 88, z + 7],
      ['fill', 'gold_block', x - 1, 89, z - 1, x + 10, 91, z + 8],
    )
}
const patch = ['fill', 'diamond_block', 512, 55, 14, 512, 55, 14]
const calls = []
const pause = (ms) => page.waitForTimeout(ms)
const shot = async (name) => {
  await pause(400)
  await page.screenshot({ path: out + name + '.png' })
  console.log(name, await page.innerText('#build-stage'))
}
try {
  const id = crypto.randomUUID(),
    url = site.url + '/api/models'
  assert.equal(
    (await page.request.post(url, { data: { id, action: 'create', name: 'Copper Viaduct' } })).status(),
    200,
  )
  const snapshot = async () => (await page.request.get(url + '?id=' + id)).json()
  await page.route('**/api/generate', async (route) => {
    const prompt = route.request().postDataJSON().messages[0].content
    const section = Number(prompt.match(/Generate ONLY section (\d+)/)?.[1] ?? 0)
    calls.push(section)
    const n = calls.length
    await new Promise((r) => setTimeout(r, 1500))
    const result =
      n === 4
        ? { error: 'Provider output limit reached.' }
        : {
            content: JSON.stringify(
              n === 7
                ? { size, ops: [patch], summary: 'Diamond marker added' }
                : section
                  ? {
                      section,
                      page: 1,
                      summary: sections[section - 1],
                      more: false,
                      size,
                      ops: ops[section - 1],
                    }
                  : { size, design: 'Stone and copper viaduct, road at y54', sections },
            ),
          }
    await route
      .fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify(result) + '\n' })
      .catch(() => {})
  })
  await page.goto(site.url + '/?model=' + id)
  await page.waitForSelector('.ml-tools button')
  await page.fill(
    '#prompt',
    'Build a 1024-block viaduct with a stone deck, pillars, gold edges and copper towers.',
  )
  await page.click('#send')
  const stage = async (text) => page.locator('#build-stage').filter({ hasText: text }).waitFor()
  await stage('Planning sections')
  await shot('planning')
  await stage('Section 2')
  await shot('progress')
  await page.click('#cancel')
  await page.getByText(/1 validated page retained/).waitFor()
  await shot('recovery')
  assert.equal((await snapshot()).plan, null)
  await pause(900)
  await page.click('#send')
  await stage('Retrying')
  await shot('retry')
  await stage('Section 3')
  await shot('resumed')
  await page.getByText(/Saved to shared library/).waitFor()
  await pause(1000)
  await shot('complete')
  await pause(1300)
  assert.deepEqual(calls, [0, 1, 2, 2, 2, 3])
  assert.deepEqual((await snapshot()).plan.ops, ops.flat())
  await page.reload()
  await page.waitForSelector('#schem[href]', { state: 'attached' })
  const bytes = await page.locator('#schem').getAttribute('href')
  const file = await (await fetch(bytes)).blob(),
    grid = await decode(file)
  assert.deepEqual([grid.width, grid.height, grid.length], size)
  for (const [, block, x, y, z] of ops.flat())
    assert.ok(grid.palette[grid.ids[x + 1024 * (z + 32 * y)]].includes(block))
  await writeFile(out + 'viaduct.schem', new Uint8Array(await file.arrayBuffer()))
  console.log(
    'Simulated provider; cancellation, no partial save, retry, 3/3 sections, reload and decoded export OK',
    calls,
    size,
    ops.flat().length,
    'ops',
    grid.count,
    'blocks',
  )
  await page.fill('#prompt', 'Add a diamond marker at the midpoint of the road.')
  await page.click('#send')
  await page.getByText(/Saved to shared library/).waitFor()
  assert.deepEqual((await snapshot()).plan.ops, [...ops.flat(), patch])
  const refined = await decode(await (await fetch(await page.locator('#schem').getAttribute('href'))).blob())
  assert.match(refined.palette[refined.ids[512 + 1024 * (14 + 32 * 55)]], /diamond_block/)
  assert.equal(refined.count, grid.count + 1)
  console.log('Reopened model: saved 84th operation, verified new diamond marker and 421377 occupied cells')
} catch (e) {
  console.error(await page.innerText('#feedback'), calls, e)
  process.exitCode = 1
} finally {
  await page.close()
  await browser.close()
  await site.close()
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-y',
    '-i',
    await page.video().path(),
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    out + 'recovery.mp4',
  ])
  await rm(storage, { recursive: true, force: true })
}
