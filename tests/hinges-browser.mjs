import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { build } from 'vite'

// Use the offline build's styles. Inject a small fixture and camera probe only in memory.
const out = 'outputs/walk'
await mkdir(out, { recursive: true })
const result = await build({ logLevel:'error', build:{ write:false }, plugins:[{
  name:'walk-fixture', enforce:'pre', transform(code,id) {
    if (id.endsWith('/src/explore.ts')) return code.replace('    get pos()', `
      aim(a,b) { yaw=a; pitch=b }, get pos()`)
    if (id.endsWith('/src/viewer.ts')) return code.replace('    bindDoors(world.batches)', `
      bindDoors(world.batches)
      window.probe = { explore, doors, install(data) { load({...data,batches:mesh(data)}) } }`)
  }
}] })
const script = result.output.find(item => item.isEntry).code
const html = (await readFile('outputs/Voxelume.html','utf8')).replace(/<script type="module">[\s\S]*?<\/script>/,
  () => `<script type="module">${script.replaceAll('</script','<\\/script')}</script>`)
function install() {
  const ids = new Uint16Array(11*12*5), palette = ['air']
  function put(x,y,z,s) {
    if (!palette.includes(s)) palette.push(s)
    ids[x+11*(z+12*y)] = palette.indexOf(s)
  }
  for (let x=0;x<11;x++) for (let z=0;z<12;z++)
    put(x,0,z,x===5||x===8||x===2?'oak_planks':'grass_block')
  for (let x=4;x<=6;x++) for (let y=1;y<=3;y++)
    put(x,y,5,x===5&&y<3?`oak_door[facing=north,half=${y===1?'lower':'upper'},hinge=left,open=false]`:y===3?'spruce_planks':'stone_bricks')
  for (const x of [7,9,10]) put(x,1,5,'oak_fence[east=true,west=true]')
  put(8,1,5,'spruce_fence_gate[facing=north,open=false]')
  put(2,0,5,'iron_trapdoor[facing=south,half=top,open=false]')
  for (const x of [1,3,7,9]) {
    put(x,1,2,'oak_log'); put(x,2,2,'oak_leaves'); put(x,3,2,'oak_leaves')
  }
  probe.install({ ids,palette,width:11,length:12,height:5,spawn:{x:5.5,y:1,z:8.2} })
  probe.explore.setMode('walk'); probe.explore.reset(); probe.explore.aim(0,-.24)
}
const browser = await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
try {
  for (const touch of [false,true]) {
    const viewport = touch ? {width:844,height:390} : {width:1080,height:640}
    const page = await browser.newPage({viewport,hasTouch:touch,recordVideo:touch?undefined:{dir:out,size:viewport}})
    const errors = []
    page.on('pageerror',e => { errors.push(e.message); console.error(e.message) })
    page.setDefaultTimeout(6000)
    await page.setContent(html)
    await page.waitForFunction(() => window.probe)
    await page.evaluate(install)
    const pause = ms => page.waitForTimeout(ms)
    const aim = async (x,z,a,b) => {
      await page.evaluate(([x,z,a,b])=>{
        if (x) Object.assign(probe.explore.pos,{x,z,y:1})
        probe.explore.aim(a,b)
      },[x,z,a,b]); await pause(400)
    }
    const shot = async (name,label) => {
      if (label) await page.locator('#walk-action:visible').filter({hasText:label}).waitFor()
      await pause(350)
      await page.screenshot({path:`${out}/${touch?'touch-':''}${name}.png`})
      console.log(touch?'touch':'desktop',name,label??'')
    }
    const changed = async n => {
      await page.waitForFunction(n=>probe.explore.overrides.size===n&&!probe.doors.busy,n)
      await pause(450)
    }
    await shot('door-closed','Open')
    if (touch) await page.tap('#walk-action')
    else await page.keyboard.press('e')
    await changed(2)
    await aim(null,null,.15,-.24)
    await shot('door-open','Close')
    if (!touch) {
      await aim(null,null,0,-.14)
      await page.keyboard.down('w')
      await page.waitForFunction(()=>probe.explore.pos.z<3.65)
      await page.keyboard.up('w')
      const z = await page.evaluate(()=>probe.explore.pos.z)
      console.log('W crossed doorway from z=8.2 to',z)
      const yaw = Math.atan2(.4,z-5.5)
      for(let i=1;i<=16;i++) { await page.evaluate(a=>probe.explore.aim(a,-.24),yaw*i/16); await pause(36) }
      await shot('through','Close')
      await page.mouse.click(viewport.width/2,viewport.height/2,{button:'right'})
      await changed(0)
      await shot('behind','Open')
    } else { await page.tap('#walk-action'); await changed(0) }
    for(const [name,x,pitch,angle,openPitch] of [['trapdoor',2.5,-.59,0,-.61],['gate',8.5,-.335,.16,-.335]]) {
      await aim(x,7.9,0,pitch)
      await shot(`${name}-closed`,'Open')
      if (touch) await page.tap('#walk-action'); else await page.keyboard.press('e')
      await changed(1)
      await aim(null,null,angle,openPitch)
      await shot(`${name}-open`,'Close')
      if (touch) await page.tap('#walk-action'); else await page.keyboard.press('e')
      await changed(0)
    }
    await aim(5.5,8.2,0,-.24)
    await page.keyboard.press('e'); await changed(2)
    for(const mode of ['fly','orbit','walk']) {
      await page.evaluate(m=>probe.explore.setMode(m),mode); await pause(180)
      if(mode!=='walk') {
        assert.ok(await page.isHidden('#walk-action')); await page.keyboard.press('e')
      }
      await changed(2)
    }
    await page.evaluate(install); await changed(0)
    assert.deepEqual(errors,[])
    console.log('PASS: session retained in Fly/Orbit/Walk; reload reset; no page errors')
    await page.close()
    if(!touch) console.log('video',await page.video().path())
  }
} finally { await browser.close() }
