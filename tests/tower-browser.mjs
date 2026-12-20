// Production bundle, isolated model storage and a deterministic streaming provider.
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { listen, preview } from './site.mjs'
import { decode } from '../src/schematic.ts'

const mode = process.argv[2] ?? 'fixed'
const out = 'outputs/tower/'
await mkdir(out, { recursive: true })
const storage = await mkdtemp(join(tmpdir(), 'tower-'))
const size = [225, 320, 225]
const sections = ['Obsidian stepped citadel', 'Tapered shaft and spires', 'Glowing eye']
const box = (r, y, h) => ['shell', 'obsidian', 112-r, y, 112-r, 112+r, h, 112+r]
const ops = [
  [box(85,0,12),box(68,13,30),box(52,31,60),box(40,61,106)],
  [box(32,107,164),box(26,165,220),box(21,221,250),
    ...[72,138].flatMap(x => [0,1,2,3].map(i => ['fill','obsidian',x+i*2,248+i*18,104+i*2,x+14-i*2,265+i*18,120-i*2]))],
  [0,1,2,3,4,5].map(i => ['fill','glowstone',84+i*4,281-i*3,106,140-i*4,285+i*3,118])
    .concat([['fill','obsidian',109,270,105,115,296,119]])
]
let start, outlines = 0
const log = (...args) => console.log(Date.now()-start, 'ms', ...args)
const provider = createServer(async (req,res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  const {messages,reasoning_effort} = JSON.parse(body)
  const prompt = messages[0].content
  const section = Number(prompt.match(/Generate ONLY section (\d+)/)?.[1] ?? 0)
  const oversized = !section && ++outlines === 1 && mode !== 'fixed'
  const content = JSON.stringify(section ? {size,section,page:1,more:false,summary:sections[section-1],ops:ops[section-1]} :
    {size,design:'Obsidian tower centered on 112,112. '.repeat(oversized ? 460 : 1),sections})
  log({section,reasoning_effort,systemChars:prompt.length,responseChars:content.length})
  res.writeHead(200, {'Content-Type':'text/event-stream'})
  for (let i=0;i<content.length;i+=1000) {
    await pause(150)
    res.write(`data: ${JSON.stringify({choices:[{delta:{content:content.slice(i,i+1000)}}]})}\n\n`)
  }
  if (section) await pause(1600)
  res.end('data: [DONE]\n\n')
  log('response ended',section)
})
process.env.VOXELUME_API_ENDPOINT = process.env.VOXELUME_PRIVATE_ENDPOINT = await listen(provider)
process.env.VOXELUME_API_KEY = 'test-only'
process.env.VOXELUME_BUILD_DIR = storage
const site = await preview()
const browser = await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
const viewport = {width:1440,height:900}
const page = await browser.newPage({viewport,recordVideo:{dir:storage,size:viewport}})
page.setDefaultTimeout(30000)
try {
  const id = crypto.randomUUID()
  const url = site.url+'/api/models'
  assert.equal((await page.request.post(url,{data:{id,action:'create',name:'Tower of Sauron'}})).status(),200)
  await page.goto(site.url+'/?model='+id)
  await page.waitForSelector('.ml-tools button')
  await page.fill('#prompt','Tower of Sauron 225 × 320 × 225, rising above the clouds, surrounded by lava, long spiral staircase to a huge glowing eye, chest with 10 lava buckets directly below the eye.')
  start = Date.now()
  await page.click('#send')
  if (mode === 'baseline') {
    await page.getByText(/Invalid design, dimensions or section list/).waitFor()
    log('Rejected: Invalid design, dimensions or section list.',await page.innerText('#count'))
  } else {
    await page.locator('#count').filter({hasText:/Preview/i}).waitFor()
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
    log('preview',await page.innerText('#count'))
    await page.screenshot({path:out+mode+'-progress.png'})
    await page.getByText(/Saved to shared library/).waitFor()
    log('saved',await page.innerText('#count'))
    const model = await (await page.request.get(url+'?id='+id)).json()
    assert.deepEqual(model.plan.ops,ops.flat())
    const file = await (await fetch(await page.getAttribute('#schem','href'))).blob()
    const grid = await decode(file)
    assert.deepEqual([grid.width,grid.height,grid.length],size)
    assert.ok(grid.ids.some(Boolean))
    log('decoded',size,grid.ids.filter(Boolean).length,'occupied')
    await pause(1200)
  }
  await page.screenshot({path:out+mode+'.png'})
  await pause(900)
} catch(e) {
  console.error((await page.innerText('body')).slice(0,650))
  throw e
} finally {
  await page.close()
  if (mode === 'fixed') await page.video().saveAs(out+'tower.webm')
  await browser.close()
  await site.close()
  await provider[Symbol.asyncDispose]()
  await rm(storage,{recursive:true,force:true})
}
