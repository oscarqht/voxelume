import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileGenerated } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { contract, checkCircuit } from '../src/circuit-check.ts'
import { preset } from '../src/interview.ts'
import { delayedAnd } from './redstone-logic.mjs'
import { cottage, switchboard } from '../src/designs.ts'
import { preview } from './site.mjs'
import { fixtureProvider } from './job-provider.mjs'

const { launchBrowser } = await import(process.env.ALPHA_BRO_BROWSER_LAUNCHER)
const out = 'outputs/advanced-redstone/'
await mkdir(out,{recursive:true})
const scratch = await mkdtemp(join(tmpdir(),'voxelume-circuit-'))
process.env.VOXELUME_BUILD_DIR = scratch
const good = switchboard(false,'lever',4)
for (const op of good.ops.slice(1)) { op[2] += 4; op[5] += 4 }
const broken = structuredClone(good)
broken.ops.push(['fill','air',6,1,2,6,1,2])
const models = { deck:['Cottage with two buttons and a retractable floor, toggle until pressed again',cottage(6)], logic:['Two levers AND gate with repeater and redstone lamp, 4 ticks', delayedAnd()], lamp:['lever and redstone lamp, 4 ticks',good], door:['Automatic door with a pressure plate'], piston:['Piston door with a lever'] }
for (const [name,[text,plan]] of Object.entries(models)) {
  const { file, report } = await compileGenerated(plan ?? preset(text),undefined,undefined,new AbortController().signal,()=>{},undefined,text)
  await writeFile(`${out}${name}.schem`,new Uint8Array(await file.arrayBuffer()))
  assert.equal(checkCircuit(await decode(file),contract(text)),report)
  console.log(name,file.size,report)
}
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms))
let response = 'generate'
const fixture = await fixtureProvider(async call => {
  const phase = response
  await sleep(950)
  if (phase === 'resume') return {size:good.size,ops:[['fill','granite',0,0,0,8,0,4]]}
  if (phase === 'fail') return {size:good.size,ops:[broken.ops.at(-1)]}
  return call.text.includes('Validation failures') ? good : broken
})
const site = await preview()
async function exercise(mode) {
  const touch = mode === 'touch', video = mode === 'desktop'
  const viewport = touch ? {width:430,height:860} : {width:1280,height:800}
  const run = await launchBrowser(chromium,{webgl:true,mode:video?'full':'visual',context:{viewport,hasTouch:touch,
    ...(video ? { recordVideo:{dir:scratch,size:viewport} } : {})}})
  try {
    const page = await run.context.newPage(), errors = []
    page.setDefaultTimeout(mode === 'agent' ? 100000 : 9000)
    page.on('pageerror',e=>{errors.push(e.message);console.error('Page error',e.message)})
    const shot = async name => { await page.screenshot({path:out+name+'.png'});console.log(name,await page.locator('#circuit').allTextContents()) }
    const wait = (selector,part) => page.waitForFunction(([s,t])=>document.querySelector(s)?.textContent.includes(t),[selector,part])
    const load = async (name,label) => {
      await page.setInputFiles('#picker',out+name+'.schem')
      await wait('#circuit',label)
      await sleep(420)
    }
    try {
      if (mode === 'deck') {
        await page.goto(site.url+'/?viewer')
        await page.waitForSelector('#walk')
        assert.equal(await page.locator('#circuit').count(), 0)
        await shot('plain-viewer')
        await load('deck','12/12')
        const click = label => page.getByText(label,{exact:true}).first().click()
        await page.click('#views > button'); await click('Top'); await click('Cutaway'); await shot('cutaway')
        await click('button · Y5'); await wait('#circuit strong','0/12'); await sleep(1400)
        await click('Show below'); await shot('basement'); await click('Show all')
        await page.click('#walk'); await page.keyboard.press('r'); await sleep(400); await shot('landing')
        await page.keyboard.down('w'); await sleep(1500); await page.keyboard.up('w'); await shot('cellar')
        await page.keyboard.press('e'); await wait('#circuit strong','12/12'); await shot('basement-e')
        await page.keyboard.press('Escape'); await page.click('#overview'); await sleep(1400)
        await click('button · Y3'); await wait('#circuit strong','0/12'); await click('Reset circuit')
        await wait('#circuit strong','12/12'); await shot('deck-reset')
      } else if (mode === 'agent') {
        const id = crypto.randomUUID()
        const res = await fetch(site.url+'/api/models',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'create',id,name:'Signal lab'})})
        assert.equal(res.status,200)
        await page.goto(`${site.url}/?model=${id}&startWithAI=1`)
        await page.fill('#prompt','Custom lever and redstone lamp with a 4 tick delay')
        await page.click('#send'); await page.waitForSelector('#build-progress:visible'); await sleep(300); await shot('building')
        await wait('#build-stage','Repairing circuit'); await shot('repairing')
        await wait('#build-stage','Minecraft circuit test'); await shot('server-check')
        await wait('#save-note','Minecraft Java 26.1'); await shot('passed')
        const download = () => page.locator('#schem').evaluate(async link =>
          Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())))
        const bytes = await download()
        assert.ok(bytes.length > 0)
        await page.locator('#circuit button').first().click()
        await wait('#circuit strong','1/1')
        assert.deepEqual(await download(), bytes)
        console.log(`Download unchanged after toggle: ${bytes.length} bytes`)
        response = 'fail'
        await page.fill('#prompt','Replace the platform with granite')
        await page.click('#send'); await wait('#feedback','No progress'); await shot('failed')
        assert.equal(await page.locator('#job-retry').textContent(),'Continue repair')
        assert.equal((await (await fetch(`${site.url}/api/models?id=${id}`)).json()).versions.length,1)
        console.log('Mock provider: failed edit left one accepted version.')
        await page.click('#job-retry'); await wait('#build-stage','Repairing circuit')
        await page.waitForSelector('#cancel:visible'); await page.click('#cancel')
        await wait('#feedback','Cancelled'); await shot('cancelled')
        assert.deepEqual(await download(), bytes)
        assert.equal((await (await fetch(`${site.url}/api/models?id=${id}`)).json()).versions.length,1)
        response = 'resume'
        await page.click('#job-retry'); await page.waitForSelector('#build-progress:visible')
        await page.waitForSelector('#build-progress', {state:'hidden'})
        await wait('#save-note','Circuit passed'); await shot('continued')
        assert.equal((await (await fetch(`${site.url}/api/models?id=${id}`)).json()).versions.length,2)
        console.log('Mock provider: cancellation preserved bytes; explicit continue saved only the checked edit.')
      } else {
        await page.goto(touch?new URL('../outputs/Voxelume.html',import.meta.url).href:site.url+'/?viewer')
        await page.waitForSelector('#save:enabled',{state:'attached'})
        assert.equal(await page.locator('#circuit').count(),0)
        await load('lamp','lever'); await page.click('#views > button'); await page.getByText('Top',{exact:true}).first().click(); await sleep(500)
        const x=touch ? viewport.width/2 : 470,y=viewport.height/2 + (touch ? 14 : 8)
        await shot(mode+'-off')
        if(touch) await page.touchscreen.tap(x,y)
        else await page.mouse.click(x,y)
        await wait('#circuit strong','1/1'); await sleep(450); await shot(mode+'-on')
        await page.getByText('Reset circuit',{exact:true}).click(); await wait('#circuit strong','0/1'); await sleep(350); await shot(mode+'-reset')
        if(video) {
          await load('door','pressure plate'); await shot('door-closed')
          await page.click('#walk')
          for (const suffix of ['', '-again']) {
            await page.keyboard.press('r'); await sleep(400); await page.keyboard.down('w')
            await wait('#circuit strong','1/1'); await shot('door-open'+suffix); await sleep(690); await page.keyboard.up('w')
            await wait('#circuit strong','0/1'); await shot('walk-through'+suffix)
          }
          await page.keyboard.press('Escape'); await sleep(350)
          await page.click('#overview'); await sleep(500); await shot('door-reset')
          await load('piston','2/2'); await shot('piston-closed')
          await page.locator('#circuit button').first().click(); await wait('#circuit strong','0/2'); await sleep(500); await shot('piston-open')
          await page.getByText('Reset circuit',{exact:true}).click(); await wait('#circuit strong','2/2'); await sleep(500); await shot('piston-reset')
          await load('logic','0/1')
          const levers = page.locator('#circuit button[aria-pressed]')
          assert.equal(await levers.count(), 2)
          await levers.first().click(); await sleep(600)
          assert.match(await page.innerText('#circuit strong'), /0\/1/)
          await shot('logic-one')
          await levers.last().click(); await wait('#circuit strong','1/1'); await shot('logic-both')
          await levers.first().click(); await wait('#circuit strong','0/1'); await shot('logic-released')
          const recording=page.video(); await page.close(); await recording.saveAs(out+'interaction.webm')
        }
      }
      assert.deepEqual(errors,[])
    } catch(error) {
      console.log((await page.locator('body').innerText()).slice(-550))
      throw error
    }
  } finally { await run.close() }
}
try { for(const mode of process.argv.length>2?process.argv.slice(2):['desktop','touch','agent','deck']) await exercise(mode) }
catch (error) { console.error(error); process.exitCode = 1 }
finally { await fixture.close(); await site.close(); await rm(scratch,{recursive:true}) }
