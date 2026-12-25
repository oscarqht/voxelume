import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { Ray, Vector3 } from 'three'
import { player, spawnPoint } from '../src/movement.ts'
import { decode } from '../src/schematic.ts'
import { listen, preview } from './site.mjs'
import { until } from './job-provider.mjs'

const baseline = process.argv.includes('--baseline')
const out = 'outputs/double-door'
const size = [10,4,9]
const put = (state, x, y, z, X = x, Y = y, Z = z) => ['fill',state,x,y,z,X,Y,Z]
const plan = open => ({
  size, summary: 'A sandstone doorway with two oak doors.',
  ops: [
    put('smooth_sandstone',0,0,0,9,0,8),
    put('cut_sandstone',2,1,4,3,3,4), put('cut_sandstone',6,1,4,7,3,4),
    put('chiseled_sandstone',4,3,4,5,3,4),
    put(`oak_door[facing=north,hinge=left,open=${open}]`,4,1,4,5,1,4),
  ],
})

await mkdir(out, { recursive: true })
const scratch = process.env.VOXELUME_BUILD_DIR = await mkdtemp(join(tmpdir(), 'voxelume-doors-'))
const calls = []
const provider = createServer(async (req, res) => {
  const chunks = await Array.fromAsync(req)
  const { messages } = JSON.parse(Buffer.concat(chunks).toString())
  const open = messages.at(-1).content[0].text.includes('fully open')
  const candidate = plan(open)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const send = content => res.write(`data: ${JSON.stringify({choices:[{delta:{content}}]})}\n\n`)
  send(JSON.stringify(candidate).slice(0,-3))
  // A complete final operation is visible while the response is still in flight.
  send(']')
  calls.push({ open, instruction: messages[0].content, finish() {
    send(']}')
    res.end('data: [DONE]\n\n')
  } })
})
const endpoint = (await listen(provider)) + '/v1'
process.env.VOXELUME_API_ENDPOINT = process.env.VOXELUME_PRIVATE_ENDPOINT = endpoint
process.env.VOXELUME_API_KEY = 'fixture-only'
let site, browser
const tag = baseline ? 'before' : 'after'
const camera = page => page.locator('#coords').evaluate(el => el.textContent.split('/').map(Number))
const screenshot = (page, name) => page.screenshot({path: join(out, `${tag}-${name}.png`)})
async function download(page, selector, ext) {
  const [item] = await Promise.all([page.waitForEvent('download'), page.click(selector)])
  assert.equal(await item.failure(), null)
  assert.ok(item.suggestedFilename().endsWith('.' + ext))
  const path = join(out, `${tag}-open.${ext}`)
  await item.saveAs(path)
  return path
}

function glbRays(bytes) {
  assert.equal(bytes.toString('ascii',0,4), 'glTF')
  assert.equal(bytes.readUInt32LE(4), 2)
  assert.equal(bytes.readUInt32LE(8), bytes.length)
  const bin = 20 + bytes.readUInt32LE(12)
  const gltf = JSON.parse(bytes.toString('utf8',20,bin))
  assert.equal(bytes.toString('ascii',bin+4,bin+8), 'BIN\0')
  assert.ok(gltf.nodes.every(node => !node.matrix && !node.translation && !node.rotation && !node.scale))
  function accessor(id) {
    const a = gltf.accessors[id], v = gltf.bufferViews[a.bufferView]
    const start = bin + 8 + (v.byteOffset ?? 0) + (a.byteOffset ?? 0)
    assert.ok([5123,5125,5126].includes(a.componentType))
    return Array.from({length:a.count}, (_,i) => a.componentType === 5126
      ? new Vector3(...[0,4,8].map(n => bytes.readFloatLE(start + i*(v.byteStride ?? 12) + n)))
      : a.componentType === 5123 ? bytes.readUInt16LE(start+i*2) : bytes.readUInt32LE(start+i*4))
  }
  const primitives = gltf.meshes.flatMap(mesh => mesh.primitives).map(p => ({
    vertices: accessor(p.attributes.POSITION), indices: accessor(p.indices),
  }))
  const target = new Vector3()
  return (x,y) => {
    const ray = new Ray(new Vector3(x-5,y-2,-.7), new Vector3(0,0,1))
    return primitives.some(({vertices,indices}) => {
      for (let i=0; i<indices.length; i+=3) {
        const hit = ray.intersectTriangle(vertices[indices[i]],vertices[indices[i+1]],vertices[indices[i+2]],false,target)
        if (hit && hit.z <= .6) return true
      }
      return false
    })
  }
}

try {
  site = await preview()
  browser = await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
  const api = site.url + '/api/models'
  for (const open of [false,true]) {
    const phase = open ? 'open' : 'closed'
    const page = await browser.newPage({ viewport: {width:1280,height:800} })
    // Use the standard browser download fallback in headless Chromium.
    await page.addInitScript(() => { window.showSaveFilePicker = undefined })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const id = crypto.randomUUID()
    assert.ok((await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'create',id,name:`Double Doors – ${phase}`})})).ok)
    await page.goto(site.url + '/?model=' + id + '&startWithAI=1')
    await page.locator('#prompt').fill(`Build a small sandstone entrance with two ${open ? 'fully open' : 'closed'} oak doors`)
    await page.locator('#send').click()
    const call = await until(() => calls[Number(open)])
    assert.equal(call.open,open)
    if (!baseline) assert.match(call.instruction,/give the left leaf hinge=left and the right leaf hinge=right/)
    await page.locator('#count').filter({hasText:'108 blocks · Preview'}).waitFor({state:'attached'})
    await page.waitForTimeout(500)
    await screenshot(page,`preview-${phase}`)
    console.log(tag,phase,'live preview rendered while generation was still in progress')
    call.finish()
    await until(async () => (await (await fetch(api + '/job?id=' + id)).json()).job?.status === 'completed',20000)
    await page.locator('#count').filter({hasText:/^108 blocks$/}).waitFor({state:'attached'})
    await page.locator('#ai-close').click()
    await page.locator('#walk').click()
    await page.keyboard.press('r')
    await page.waitForFunction(() => Number(document.querySelector('#coords').textContent.split('/')[0]) === 4.5)
    await page.evaluate(() => {
      const coords = document.querySelector('#coords')
      const stop = new MutationObserver(() => {
        if (Number(coords.textContent.split('/')[0]) < 4.9) return
        stop.disconnect()
        document.dispatchEvent(new KeyboardEvent('keyup', {key:'d',code:'KeyD'}))
      })
      stop.observe(coords, {childList:true})
    })
    await page.keyboard.down('d')
    try { await page.waitForFunction(() => Number(document.querySelector('#coords').textContent.split('/')[0]) >= 4.9) }
    finally { await page.keyboard.up('d') }
    const start = await camera(page)
    assert.ok(start[0]>=4.9 && start[0]<5.3, `expected centered approach: ${start}`)
    await screenshot(page,`walk-${phase}`)
    await page.keyboard.down('w')
    try {
      if (open && !baseline)
        await page.waitForFunction(() => Number(document.querySelector('#coords').textContent.split('/')[2]) < 3.7)
      else
        await page.waitForTimeout(1700)
    } finally { await page.keyboard.up('w') }
    const end = await camera(page)
    if (open && !baseline) assert.ok(end[2] < 3.7)
    else assert.ok(end[2] >= 5 && end[2] < start[2], `expected blocked walk: ${end}`)
    console.log(tag,phase,'walk',start,'→',end)
    if (open && !baseline) await screenshot(page,'walk-crossed')
    if (!open) { assert.deepEqual(errors,[]); await page.close(); continue }

    await page.locator('#overview').click()
    await page.locator('#export-model').click()
    const schem = await download(page,'#download-schem','schem')
    await page.locator('#export-model').click()
    await page.locator('#export-panel [value=glb]').click()
    const glb = await download(page,'#export-file','glb')
    const schematic = await decode(new Blob([await readFile(schem)]))
    for (const [x,hinge] of [[4,'left'], [5,baseline ? 'left' : 'right']]) {
      for (const [y,half] of [[1,'lower'],[2,'upper']]) {
        const state = schematic.palette[schematic.ids[x + 10*(4+9*y)]]
        assert.equal(state,`oak_door[facing=north,half=${half},hinge=${hinge},open=true]`)
        console.log(tag,'Sponge v3',x,y,4,state)
      }
    }
    const walker = player({...schematic,spawn:spawnPoint(schematic)})
    walker.place({x:5,y:1,z:6})
    for (let i=0;i<65;i++) walker.move({right:0,forward:1,jump:false,lift:0,fast:false},0,1/60,false)
    assert.equal(walker.pos.z < 4,!baseline)
    console.log(tag,'reloaded Sponge collision at central x=5: final z',walker.pos.z)
    const ray = glbRays(await readFile(glb))
    const samples = [4.08,4.75,5.08,5.25,5.92]
    for (const y of [1.5,2.5]) {
      const hits = samples.map(x => ray(x,y))
      assert.deepEqual(hits,baseline ? [true,false,true,false,false] : [true,false,false,false,true])
      console.log(tag,'GLB mesh hits at Y',y,JSON.stringify(Object.fromEntries(samples.map((x,i) => [x,hits[i]]))))
    }
    await page.goto(site.url + '/?viewer=1')
    await page.locator('#picker').setInputFiles(schem)
    await page.locator('#name').filter({hasText:`${tag}-open.schem`}).waitFor()
    await page.waitForTimeout(500)
    await screenshot(page,'reimported')
    console.log(tag,'downloaded Sponge .schem reopened in the browser')
    assert.deepEqual(errors,[])
    await page.close()
  }
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await browser?.close()
  provider.closeAllConnections()
  await provider[Symbol.asyncDispose]()
  await site?.close()
  await rm(scratch,{recursive:true,force:true})
}
