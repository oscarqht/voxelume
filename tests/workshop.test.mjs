import test from 'node:test'
import assert from 'node:assert/strict'
import { read, Int16 } from 'nbtify'
import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { block } from '../src/blocks.ts'
import { contents } from '../src/inventories.ts'
import { registry } from '../src/java-registry.ts'

const pos = x => [x,0,0]
const place = (name,x=0,y=0,z=0) => ['fill',name,x,y,z,x,y,z]
const row = (...states) => ({size:[states.length,1,1],ops:states.map((s,x) => place(s,x))})
const item = (x,id,slot=0,count=1) => ({pos:pos(x),items:[{slot,id,count}]})
const raw = async file => (await read(new Uint8Array(await file.arrayBuffer()))).data.Schematic.Blocks.BlockEntities
const state = (grid,i) => grid.palette[grid.ids[i]]
const book = {title:'Field notes',author:'A',pages:['<b>Plain text</b>','Stone & steel']}

test('workshop, utility, terrain and architectural families compile with Java states', async () => {
  const plan = row('loom','cartography_table','smithing_table','fletching_table','stonecutter','grindstone','anvil',
    'brewing_stand','enchanting_table','campfire','soul_campfire','water_cauldron[level=2]','composter[level=8]',
    'tuff_brick_stairs','waxed_oxidized_cut_copper_slab','bamboo_mosaic','potted_poppy','farmland','bell','beacon',
    'vault','trial_spawner','sculk_sensor','conduit','observer','daylight_detector','scaffolding')
  const {file} = await compile(plan)
  const g = await decode(file)
  assert.equal(g.count,plan.ops.length)
  for (const i of [4,5,6,7,8,9,10,11,12,13,14,16,17,18,21,23,26]) assert.equal(block(state(g,i)).full,false,state(g,i))
  const ids = (await raw(file)).map(e => e.Id)
  for (const kind of ['trial_spawner','vault','enchanting_table','campfire','bell','beacon','conduit']) assert.ok(ids.includes('minecraft:'+kind))
  for (const name of registry.keys()) for (const {lo,hi} of block(name).parts)
    assert.ok(lo.every((v,i) => v < hi[i] && Number.isFinite(hi[i])),name)
})

test('rail curves, grades and crops derive from the final unsupported or supported cells', async () => {
  const plan = {size:[3,3,2],ops:[['fill','stone',0,0,0,2,0,1],place('rail',0,1),place('rail',0,1,1),
    place('powered_rail',1,1),place('stone',2,1),place('detector_rail',2,2),place('farmland',1,0,1),place('wheat[age=7]',1,1,1)]}
  const a = await compile(plan), g = await decode(a.file)
  assert.equal(state(g,6),'rail[shape=south_east]')
  assert.match(state(g,7),/ascending_east/)
  assert.equal(a.plan.ops[1][1],'rail')
  const b = await compile({size:plan.size,ops:[place('air',0,1,1)]},a.plan)
  assert.equal(state(await decode(b.file),6),'rail[shape=east_west]')
  await assert.rejects(compile({size:plan.size,ops:[place('air',1,0,1)]},a.plan),/farmland/)
  await assert.rejects(compile({size:plan.size,ops:[place('air',1,0)]},a.plan),/Rail/)
})

test('sign faces, banner patterns and books survive raw export and safe display', async () => {
  const stock = item(3,'written_book',5)
  stock.items[0].book = book
  const {file} = await compile({...row('oak_sign','red_banner','lectern','chiseled_bookshelf'),inventories:[stock],entities:[
    {pos:pos(0),front:['Hello'],back:['Bye'],glowing:true,waxed:true},
    {pos:pos(1),patterns:[{pattern:'cross',color:'white'}]}, {pos:pos(2),book,page:1}]})
  const [sign,banner,lectern] = await raw(file)
  assert.equal(sign.Data.front_text.messages.length,4)
  assert.equal(Number(sign.Data.is_waxed),1)
  assert.equal(banner.Data.patterns[0].pattern,'minecraft:cross')
  assert.equal(Number(lectern.Data.Page),1)
  const g = await decode(file)
  assert.match(contents(g,0).text,/Hello[\s\S]*Bye/)
  assert.equal(contents(g,1).text,'white cross')
  assert.match(contents(g,2).text,/Stone & steel/)
  assert.deepEqual(contents(g,3).items[0].book,book)
  assert.match(state(g,2),/has_book=true/)
  assert.match(state(g,3),/slot_5_occupied=true/)
})

test('machine capacities, furnace shorts, brewing fields, disabled slots and mob data', async () => {
  const plan = row('furnace','hopper','dispenser','dropper','crafter','brewing_stand','spawner')
  const inventories = [item(0,'coal',1),item(1,'iron_ingot',4),item(2,'arrow',8),item(3,'diamond',8),item(4,'stick',8),item(5,'glass_bottle',2)]
  const entities = [{burnTime:40,cookTime:5,cookTimeTotal:120},{cooldown:8},{},{},{disabledSlots:[1,4]},
    {brewTime:310,fuel:10},{mob:'skeleton',delay:30}].map((e,x) => ({...e,pos:pos(x)}))
  const {file} = await compile({...plan,inventories,entities})
  const tags = (await raw(file)).map(e => e.Data)
  assert.ok(tags[0].BurnTime instanceof Int16)
  assert.equal(Number(tags[0].CookTimeTotal),120)
  assert.equal(Number(tags[1].TransferCooldown),8)
  assert.deepEqual([...tags[4].disabled_slots],[1,4])
  assert.equal(Number(tags[5].Fuel),10)
  assert.equal(tags[6].SpawnData.entity.id,'minecraft:skeleton')
  const g = await decode(file)
  assert.match(state(g,0),/lit=true/)
  assert.match(state(g,5),/has_bottle_2=true/)
  assert.deepEqual(inventories.map((_,i) => contents(g,i).slots),[3,5,9,9,9,5])
  assert.match(contents(g,4).text,/1, 4/)
})

test('configuration-only changes retain other records and overlays discard stale settings', async () => {
  const base = row('oak_sign','hopper')
  const a = await compile({...base,entities:[{pos:pos(0),front:['A']},{pos:pos(1),cooldown:4}]})
  const b = await compile({size:base.size,ops:[],entities:[{pos:pos(0),front:['B']}]},a.plan)
  assert.equal(contents(await decode(b.file),0).text,'B')
  assert.equal(b.plan.entities.length,2)
  const c = await compile({size:base.size,ops:[place('stone',1)],entities:[{pos:pos(0)}]},b.plan)
  assert.equal(c.plan.entities,undefined)
  assert.equal((await raw(c.file)).length,1)
})

test('reject illegal states, items, content and mismatched or conflicting settings', async () => {
  for (const state of ['powered_rail[shape=north_east]','wheat[age=8]','hopper[facing=up]','command_block','water_cauldron[level=0]'])
    await assert.rejects(compile(row(state)))
  for (const [name,settings] of [['furnace',{cookTime:200}],['oak_sign',{front:Array(5).fill('a')}],['oak_sign',{Command:'no'}],
    ['lectern',{book,page:2}],['spawner',{mob:'unknown'}],['hopper',{front:[]}],['crafter',{disabledSlots:[8,8]}]])
    await assert.rejects(compile({...row(name),entities:[{pos:pos(0),...settings}]}))
  for (const [name,stock] of [['hopper',item(0,'iron_pickaxe',0,2)],['crafter',item(0,'stick',9)],['brewing_stand',item(0,'coal',4)]])
    await assert.rejects(compile({...row(name),inventories:[stock]}))
  await assert.rejects(compile({...row('crafter'),inventories:[item(0,'coal')],entities:[{pos:pos(0),disabledSlots:[0]}]}))
})

test('Java models have no overlapping coplanar faces pointing the same way', () => {
  for (const [name, fields] of registry) {
    let variants = ['']
    for (const [key, values] of Object.entries(fields))
      variants = variants.flatMap(prefix => values.map(v => `${prefix}${key}=${v},`))
    for (const props of variants) {
      const state = props ? `${name}[${props.slice(0,-1)}]` : name
      const { parts } = block(state)
      for (let i = 0; i < parts.length; i++) for (let j = 0; j < i; j++) {
        const a = parts[i], b = parts[j]
        // Touching at a joint is fine; competing outward faces require positive overlap.
        if (!a.lo.every((v,k) => v < b.hi[k] && b.lo[k] < a.hi[k])) continue
        for (const side of ['lo','hi'])
          if (a[side].some((v,k) => v === b[side][k])) assert.fail(`${state}: parts ${j} and ${i} share a ${side} face`)
      }
    }
  }
})
