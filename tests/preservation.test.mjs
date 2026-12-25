import test from 'node:test'
import assert from 'node:assert/strict'
import { read, write, Int8, Int32, Float32 } from 'nbtify'
import { blockState, compile, recoverDraft } from '../src/generation.ts'
import { importedPlan } from '../src/generator-panel.ts'
import { context, previewOps } from '../src/sections.ts'
import { importContext } from '../src/preservation.ts'

const put = (block,x) => ['fill',block,x,0,0,x,0,0]
const raw = async file => (await read(new Uint8Array(await file.arrayBuffer()))).data.Schematic
const fileOf = async Schematic => new File([await write({Schematic},{compression:'gzip'})],'test.schem')
const save = plan => compile(JSON.parse(JSON.stringify(plan)))

test('generated leaves stay persistent through staged preview, recovery, edit and Sponge export', async () => {
  const size = [3,1,1]
  const ops = [put('minecraft:cherry_leaves[waterlogged=true,persistent=false,distance=7]',0), put('azalea_leaves',1)]
  const expected = ['cherry_leaves[distance=7,persistent=true,waterlogged=true]', 'azalea_leaves[persistent=true]']
  const stage = await compile({size,ops:previewOps([],ops.slice(0,1))})
  const full = await compile({size,ops})
  const edit = await compile({size,ops:[put('flowering_azalea_leaves[persistent=false]',2)]},full.plan)
  for (const [result, states] of [[stage,expected.slice(0,1)], [await recoverDraft({size,ops}),expected],
    [full,expected], [edit,[...expected,'flowering_azalea_leaves[persistent=true]']]]) {
    assert.deepEqual(result.plan.ops.map(op=>op[1]),states)
    const {Palette,Data} = (await raw(result.file)).Blocks
    const names = Object.keys(Palette)
    assert.deepEqual(states.map((_,i)=>names.find(name=>Number(Palette[name])===Data[i])),states.map(s=>'minecraft:'+s))
  }
  assert.equal(blockState('vine'), 'vine')
  assert.equal(blockState('stone[persistent=true]'), undefined)
})

test('replacement leaves are persistent while imported leaves keep their original state', async () => {
  const size = [2,1,1]
  const result = await compile({size,ops:[put('unknown_foliage',0)]},undefined,async ()=>'oak_leaves')
  assert.equal(result.plan.ops[0][1], 'oak_leaves[persistent=true]')
  const source = await raw(result.file)
  const palette = source.Blocks.Palette
  palette['minecraft:oak_leaves[persistent=false]'] = palette['minecraft:oak_leaves[persistent=true]']
  delete palette['minecraft:oak_leaves[persistent=true]']
  const imported = await importedPlan(await fileOf(source))
  const edit = await compile({size,ops:[put('oak_leaves[persistent=false]',1)]},imported)
  const {Palette,Data} = (await raw(edit.file)).Blocks
  assert.equal(Number(Palette['minecraft:oak_leaves[persistent=false]']),Data[0])
  assert.equal(Number(Palette['minecraft:oak_leaves[persistent=true]']),Data[1])
})

test('workshop and decorative settings survive editable import, refinement and save', async () => {
  const machines = [
    ...['furnace','blast_furnace','smoker'].map(name=>[name,{burnTime:8,cookTime:4,cookTimeTotal:80},'iron_ore']),
    ['brewing_stand',{fuel:4,brewTime:28},'potion'],['hopper',{cooldown:6},'bread'],
    ['dispenser',null,'arrow'],['dropper',null,'paper'],['purple_shulker_box',null,'diamond'],
    ['chiseled_bookshelf',{lastSlot:0},'book'],['crafter',{disabledSlots:[1,4]},'stick'],
    ['campfire',{cookingTimes:[8,0,0,0],cookingTotals:[600,0,0,0]},'beef'],
    ['blue_banner',{patterns:[{pattern:'cross',color:'red'}]}],
    ['decorated_pot',{sherds:['brick','angler_pottery_sherd','brick','brick']},'emerald'],
    ['oak_hanging_sign',{front:['Hello'],back:['Bye'],color:'red',backColor:'blue',backGlowing:true}],
    ['jukebox',{disc:'music_disc_cat'}],['beacon',{primary:'speed',secondary:'regeneration'}],
    ['spawner',{mob:'pig',delay:20}],['comparator',{outputSignal:9}],['sculk_sensor',{lastVibration:8}],
  ]
  const size = [machines.length,1,1]
  const base = await compile({size,ops:machines.map(([name],i)=>put(name,i)),
    entities:machines.flatMap(([,config],i)=>config ? [{pos:[i,0,0],...config}] : []),
    inventories:machines.flatMap(([,,id],i)=>id ? [{pos:[i,0,0],items:[{slot:0,id,count:1}]}] : [])})
  const p = await importedPlan(base.file)
  assert.equal(p.preserved,undefined)
  assert.equal(p.entities.length,base.plan.entities.length)
  assert.equal(p.inventories.length,base.plan.inventories.length)
  const changed = await compile({size,ops:[],entities:[{pos:[4,0,0],cooldown:12}]},p)
  const reopened = await importedPlan((await save(changed.plan)).file)
  assert.equal(reopened.entities.find(e=>e.pos[0]===4).cooldown,12)
  assert.deepEqual(reopened.inventories,p.inventories)
})

test('opaque records keep typed data through resizing, recovery and repeated edits', async () => {
  const blocks = ['player_head','zombie_head','bee_nest','beehive','sculk_shrieker','decorated_pot','stone']
  const s = await raw((await compile({size:[7,2,1],ops:blocks.map(put)})).file)
  s.Metadata = {Name:'Imported', Nested:{value:5n}}
  s.Offset = new Int32Array([-7,4,-12])
  const data = [{profile:{name:'private',properties:[{name:'textures',value:'sample'}]}},{note_block_sound:'minecraft:test'},
    {bees:[{entity_data:{id:'minecraft:bee'}}]},{bees:[{ticks_in_hive:new Int32(42)}]},
    {listener:{ticks:new Int32(1)}},{item:{id:'minecraft:apple',count:new Int32(1)}}]
  s.Blocks.BlockEntities.forEach((r,i)=>r.Data=data[i])
  s.Blocks.Palette['example:carving'] = s.Blocks.Palette['minecraft:stone']
  delete s.Blocks.Palette['minecraft:stone']
  s.Blocks.BlockEntities.push({Id:'example:carving',Pos:new Int32Array([6,0,0]),Data:{values:new Int32Array([2,3]),time:42n}})
  const p = await importedPlan(await fileOf(s))
  assert.ok(p.preserved)
  assert.equal(context(p).preserved,undefined)
  assert.ok(!JSON.stringify(await importContext(p)).includes('private'))
  const change = {size:[9,3,2],ops:[put('gold_block',8)]}
  for (const fn of [compile,recoverDraft]) {
    const result = await fn(change,p)
    const copy = await raw((await save(result.plan)).file)
    assert.deepEqual(copy.Blocks.BlockEntities,s.Blocks.BlockEntities)
    assert.deepEqual(copy.Offset,s.Offset)
    assert.deepEqual(copy.Metadata,s.Metadata)
    assert.ok(copy.Blocks.Palette['example:carving'])
    await importedPlan(await fileOf(copy))
    await assert.rejects(fn({...change,ops:[put('air',6)]},p),/Protected/)
  }
  s.Blocks.BlockEntities[0].Data.Command='not allowed'
  await assert.rejects(importedPlan(await fileOf(s)),/safely preserve/)
})

test('actor identities, equipment, passengers and trades survive edits without duplicate entities', async () => {
  const size=[8,4,3]
  const s=await raw((await compile({size,ops:[['fill','stone',0,0,0,7,0,2]]})).file)
  const item={id:'minecraft:filled_map',count:new Int32(1)}
  s.Entities = [
    ['item_frame',{Item:item,TileX:new Int32(1),ItemRotation:new Int8(1)}],['glow_item_frame',{Item:item}],
    ['painting',{variant:'minecraft:kebab'}],['armor_stand',{ArmorItems:[item],Pose:{Head:[new Float32(2)]}}],
    ['villager',{VillagerData:{profession:'minecraft:farmer'},Offers:{Recipes:[{sell:item}]}}],
    ['wolf',{Owner:new Int32Array([1,2,3,4])}],['cow',{CustomName:'Daisy'}],
    ['boat',{Passengers:[{id:'minecraft:pig'}]}],['chest_minecart',{Items:[item]}],
  ].map(([id,Data])=>({Id:'minecraft:'+id,Pos:[1.5,1,1.5],Data}))
  const p=await importedPlan(await fileOf(s))
  assert.deepEqual((await raw((await save(p)).file)).Entities,s.Entities)
  const moved=await compile({size,ops:[],moves:[{source:0,pos:[3.5,1,1.5],rotation:5}],
    creatures:p.creatures.map(c=>c.type==='villager'?{...c,x:2.5}:c)},p)
  const next=await compile({size,ops:[put('diamond_block',7)]},moved.plan)
  const file=(await save(next.plan)).file, copy=await raw(file)
  assert.equal(copy.Entities.length,s.Entities.length)
  assert.equal(+copy.Entities[0].Data.TileX,3)
  assert.equal(+copy.Entities[0].Data.ItemRotation,5)
  assert.equal(copy.Entities[4].Pos[0],2.5)
  assert.deepEqual(copy.Entities[4].Data.Offers,s.Entities[4].Data.Offers)
  assert.deepEqual(copy.Entities.slice(5),s.Entities.slice(5))
  await importedPlan(file)
  await assert.rejects(compile({size,ops:[],moves:[{source:0,pos:[-1,0,0]}]},p))
  await assert.rejects(compile({size,ops:[],creatures:[]},p),/source IDs/)
})

test('literal beds and hanging lanterns survive edits without generating halves or supports', async () => {
  const size = [3,3,2]
  const source = await raw((await compile({size,ops:[put('stone',0),put('deepslate_tiles',1),
    ['fill','glass',0,1,1,0,1,1],['fill','polished_blackstone_brick_slab[type=top]',0,2,1,0,2,1]]})).file)
  const palette = source.Blocks.Palette
  for (const [from,to] of [['stone','gray_bed[facing=east]'],['glass','lantern[hanging=true]']]) {
    palette['minecraft:'+to] = palette['minecraft:'+from]
    delete palette['minecraft:'+from]
  }
  source.Metadata = {Name:'Literal cells'}
  const original = await importedPlan(await fileOf(source))
  const edited = await compile({size,ops:[put('gold_block',2)]},original)
  const reopened = await save(edited.plan)
  const result = await raw(reopened.file)
  const states = blocks => Array.from(blocks.Data,id=>Object.keys(blocks.Palette).find(k=>+blocks.Palette[k]===id))
  const expected = states(source.Blocks)
  expected[2] = 'minecraft:gold_block'
  assert.deepEqual(states(result.Blocks),expected)
  assert.deepEqual(result.Metadata,source.Metadata)
  await assert.rejects(compile({size,ops:[put('stone',0)]},original),/Protected imported block/)
  await assert.rejects(compile({size,ops:[put('gray_bed[facing=east]',0),put('stone',1)]}),/matching foot and head/)
})
