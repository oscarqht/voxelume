import test from 'node:test'
import assert from 'node:assert/strict'
import { contents } from '../src/inventories.ts'
import { read, Int8, Int32 } from 'nbtify'
import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { block, faceTexture } from '../src/blocks.ts'
import { pixels } from '../src/pixels.ts'

const size = [7, 3, 5]
const cell = (x, y, z) => x + size[0] * (z + size[2] * y)
const place = (state, x) => ['fill', state, x, 1, 3, x, 1, 3]

test('interior states round-trip and only final containers have empty Sponge v3 entities', async () => {
  const states = ['chest[facing=east,type=single,waterlogged=false]', 'barrel[facing=up,open=false]',
    'furnace[facing=south,lit=true]', 'blast_furnace', 'smoker', 'crafting_table']
  const first = await compile({ size, ops: [...states.map(place), place('chest', 6)] })
  const { file } = await compile({ size, ops: [place('air', 6)] }, first.plan)
  assert.deepEqual((await decode(file)).palette.slice(1, 7), states)
  const { data } = await read(new Uint8Array(await file.arrayBuffer()))
  const entities = data.Schematic.Blocks.BlockEntities
  assert.equal(entities.length, 5)
  entities.forEach(({ Id, Pos, Data }, i) => {
    assert.equal(Id, 'minecraft:' + states[i].split('[')[0])
    assert.deepEqual([...Pos], [i, 1, 3])
    assert.equal(Data.Items.length, 0)
  })
})

test('reject invalid interior states and unpaired double chests', async () => {
  for (const state of ['chest[type=left]', 'chest[facing=up]', 'barrel[lit=true]',
    'smoker[facing=down]', 'furnace[lit=yes]', 'blast_furnace[lit=true,lit=false]'])
    await assert.rejects(compile({ size, ops: [place(state, 0)] }))
})

test('interior shapes and textures distinguish fronts, lids and work surfaces', () => {
  const chest = block('chest[facing=east]')
  assert.equal(chest.full, false)
  assert.equal(chest.parts[0].hi[1], 14/16)
  assert.equal(chest.parts[1].hi[0], 1)
  assert.equal(block('chest[facing=north]').parts[1].lo[2], 0)
  assert.equal(faceTexture('barrel[facing=down,open=true]', 3), 'barrel_top_open')
  assert.equal(faceTexture('barrel[facing=down]', 2), 'barrel_bottom')
  assert.equal(faceTexture('smoker[facing=south,lit=true]', 4), 'smoker_front_on')
  assert.notDeepEqual(pixels(faceTexture('crafting_table', 2)), pixels(faceTexture('crafting_table', 0)))
})

test('side-by-side chests pair in all four directions without crossing rows', async () => {
  for (const [dir, dx, dz] of [['north',1,0], ['south',-1,0], ['west',0,-1], ['east',0,1]]) {
    const state = `chest[facing=${dir}]`
    const x = 2 + dx, z = 2 + dz
    const { file } = await compile({ size, ops: [['fill', state, 2,1,2,2,1,2], ['fill', state,x,1,z,x,1,z]] })
    const grid = await decode(file)
    const i = cell(2,1,2), j = cell(x,1,z)
    assert.match(grid.palette[grid.ids[i]], /type=left/)
    assert.match(grid.palette[grid.ids[j]], /type=right/)
    assert.equal(contents(grid, i).slots, 54)
    assert.deepEqual(contents(grid, i), contents(grid, j))
  }
  const { file } = await compile({ size, ops: [place('chest', 6), ['fill','chest',0,1,4,0,1,4],
    place('chest[type=single]', 5), place('chest[facing=south]', 4)] })
  const grid = await decode(file)
  for (const i of [cell(4,1,3), cell(5,1,3), cell(6,1,3), cell(0,1,4)]) assert.equal(contents(grid, i).slots, 27)
})

test('stocked chest halves use Java stack tags, retain edits and split cleanly', async () => {
  const stock = { pos:[1,1,3], name:'Supplies', items:[{slot:26,id:'bread',count:6,name:'Rations'}] }
  const first = await compile({ size, ops:[place('chest', 0), place('chest', 1)], inventories:[stock] })
  const { data } = await read(new Uint8Array(await first.file.arrayBuffer()))
  const item = data.Schematic.Blocks.BlockEntities[1].Data.Items[0]
  assert.ok(item.Slot instanceof Int8 && item.count instanceof Int32)
  assert.equal(item.id, 'minecraft:bread')
  const second = await compile({ size, ops:[], inventories:[{pos:[0,1,3],items:[{slot:0,id:'diamond',count:2}]}] }, first.plan)
  const combined = contents(await decode(second.file), cell(0,1,3))
  assert.equal(combined.name, 'Supplies')
  assert.deepEqual(combined.items.map(i => [i.slot, i.count]), [[26,6],[27,2]])
  const split = await compile({ size, ops:[place('air', 0)] }, second.plan)
  const single = contents(await decode(split.file), cell(1,1,3))
  assert.equal(single.slots, 27)
  assert.equal(single.items[0].name, 'Rations')
  assert.equal(split.plan.inventories.length, 1)
})

test('reject misplaced inventories, duplicate slots, invalid IDs and excessive counts', async () => {
  const item = { slot:0, id:'coal', count:8 }
  for (const items of [[item,item], [{...item,slot:3}], [{...item,count:65}], [{...item,id:'bad[id]'}]])
    await assert.rejects(compile({size,ops:[place('furnace',0)],inventories:[{pos:[0,1,3],items}]}))
  await assert.rejects(compile({size,ops:[place('stone',0)],inventories:[{pos:[0,1,3],items:[item]}]}))
})
