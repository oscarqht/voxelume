import test from 'node:test'
import assert from 'node:assert/strict'
import { read, write } from 'nbtify'
import { compile, compileGenerated, compileGenerationPreview, recoverDraft } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { contents } from '../src/inventories.ts'
import { block, faceTexture } from '../src/blocks.ts'
import { swing } from '../src/hinges.ts'

const put = (name, x, y = 0, z = 0) => ['fill',name,x,y,z,x,y,z]
const size = [6,4,6]
const at = (g,x,y=0,z=0) => g.palette[g.ids[x+g.width*(z+g.length*y)]]
const grid = async (...ops) => decode((await compile({size,ops})).file)
const colors = 'white light_gray gray black brown red orange yellow lime green cyan light_blue blue purple magenta pink'.split(' ')

test('trapped pairs combine inventories but never join ordinary or ender chests', async () => {
  const ops = ['chest','trapped_chest','trapped_chest','ender_chest','cyan_shulker_box[facing=down]','shulker_box'].map((s,x) => put(s,x))
  const stock = x => ({pos:[x,0,0],items:[{id:'bread',count:2,slot:26}]})
  const {file} = await compile({size,ops,inventories:[stock(1),stock(4)]})
  const g = await decode(file)
  assert.equal(contents(g,0).slots,27)
  assert.equal(contents(g,1).slots,54)
  assert.equal(contents(g,2).items[0].slot,53)
  assert.equal(contents(g,3),undefined)
  assert.equal(contents(g,4).items[0].count,2)
  const {data} = await read(new Uint8Array(await file.arrayBuffer()))
  const entities = data.Schematic.Blocks.BlockEntities
  assert.deepEqual(entities.map(e => e.Id.split(':')[1]), ['chest','trapped_chest','trapped_chest','ender_chest','shulker_box','shulker_box'])
  assert.equal(entities[3].Data.Items,undefined)
  await assert.rejects(compile({size,ops,inventories:[stock(3)]}), /container/)
  await assert.rejects(grid(put('chest[type=left]',0),put('trapped_chest[type=right]',1)), /matching/)
})

test('all bed colors and shulker variants survive a multibyte palette', async () => {
  const ops = []
  for (const [x,c] of colors.entries()) {
    ops.push(put(c+'_bed',x,0,1))
    for (const [z,f] of ['north','east','south','west','up','down'].entries())
      ops.push(put(`${c}_shulker_box[facing=${f}]`,x,0,z+2))
  }
  const {file} = await compile({size:[16,1,8],ops})
  const g = await decode(file)
  assert.ok(g.palette.length > 128)
  for (const [x,c] of colors.entries()) {
    assert.equal(at(g,x),`${c}_bed[facing=north,part=head]`)
    assert.match(at(g,x,0,1),/part=foot/)
    assert.equal(faceTexture(at(g,x),2),c+'_wool')
    assert.equal(at(g,x,0,7),`${c}_shulker_box[facing=down]`)
  }
  const {data} = await read(new Uint8Array(await file.arrayBuffer()))
  assert.equal(data.Schematic.Blocks.BlockEntities.filter(e => e.Id === 'minecraft:bed').length,32)
})

test('doors preserve hinges and reject conflicts, overflow and mismatched partners', async () => {
  const g = await grid(put('oak_door[open=true,hinge=right]',0), put('iron_trapdoor[half=top]',1), put('spruce_fence_gate[open=true]',2))
  assert.equal(at(g,0,1),'oak_door[facing=north,half=upper,hinge=right,open=true]')
  assert.equal(block(at(g,0)).parts[0].lo[0],13/16)
  assert.equal(block(at(g,1)).parts[0].lo[1],13/16)
  assert.ok(block(at(g,2)).parts.every(b => b.hi[0] <= .125 || b.lo[0] >= .875))
  await assert.rejects(grid(put('oak_door',0),put('stone',0,1)),/clear/)
  await assert.rejects(grid(put('red_bed[facing=east]',5)),/clear/)
  await assert.rejects(grid(put('red_bed',0,0,1),put('blue_bed[part=head]',0)),/matching/)
  for (const s of ['torch[facing=east]','oak_fence[north=low]','ender_chest[type=left]','iron_door[waterlogged=true]'])
    await assert.rejects(grid(put(s,0)),/Unsupported/)
})

const generated = (plan, previous) => compileGenerated(plan, previous, undefined, new AbortController().signal, () => {})
const door = (facing, hinge = 'left', open = true) => `oak_door[facing=${facing},hinge=${hinge},open=${open}]`

for (const [facing, x, z] of [['north',3,2], ['east',2,3], ['south',1,2], ['west',2,1]]) {
  test(`generated ${facing} double doors use outer hinges in both halves and preserve each leaf's state`, async () => {
    const closed = door(facing, 'left', false)
    const raw = { size, ops: [put(door(facing), x, 1, z), put(closed, 2, 1, 2),
      put(closed.replace(',hinge', ',half=upper,hinge'), 2, 2, 2)] }
    const completed = await generated(raw)
    const preview = await compileGenerationPreview(raw)
    const recovered = await recoverDraft(raw)
    const recompiled = await compile(JSON.parse(JSON.stringify(completed.plan)))
    for (const {file} of [completed, preview, recovered, recompiled]) {
      const g = await decode(file)
      for (const [y, half] of [[1,'lower'], [2,'upper']]) {
        assert.equal(at(g,2,y,2), closed.replace(',hinge', `,half=${half},hinge`))
        assert.equal(at(g,x,y,z), door(facing,'right').replace(',hinge', `,half=${half},hinge`))
      }
      const left = swing(at(g,2,1,2),0,1)
      const right = swing(at(g,x,1,z).replace('open=true','open=false'),0,1)
      assert.ok(left.elements[2] * right.elements[2] < 0, 'opening rotations must have opposite signs')
    }
    assert.match(at(await decode((await compile(raw)).file),x,1,z), /hinge=left/)
  })
}

test('generated doors leave single doors, ambiguous runs and nonmatching neighbors alone', async () => {
  const north = door('north', 'right')
  const ops = [put(north,0,0,0), put(north,1,0,0), put(north,2,0,0), put(north,3,0,0),
    put(north,5,0,0), put(north,0,0,1), put(door('south','right'),1,0,1),
    put(north,2,0,1), put(north.replace('oak','iron'),3,0,1), put(north,4,0,1), put(north,5,1,1)]
  const original = await decode((await compile({size,ops})).file)
  const actual = await decode((await generated({size,ops})).file)
  assert.deepEqual(actual.palette, original.palette)
  assert.deepEqual(actual.ids, original.ids)
})

test('generated pairing leaves a protected imported leaf and its neighbor alone', async () => {
  const north = door('north')
  const preserved = Buffer.from(await write({
    Cells: ['lower','upper'].map((half,y) => ({ Pos: new Int32Array([2,y,2]), State: north.replace(',hinge', `,half=${half},hinge`) })),
    Entities: [], Offset: new Int32Array([-3,0,-6]),
  })).toString('base64')
  const g = await decode((await generated({size,ops:[put(north,3,0,2)]}, {size,ops:[],preserved})).file)
  for (const [y, half] of [[0,'lower'], [1,'upper']]) {
    assert.equal(at(g,2,y,2), north.replace(',hinge', `,half=${half},hinge`))
    assert.equal(at(g,3,y,2), north.replace(',hinge', `,half=${half},hinge`))
  }
})

test('panes, fences, walls and gates connect only on matching sides after overlays', async () => {
  const ops = [put('oak_fence',0),put('oak_fence_gate',1),put('brick_wall',2),put('brick_wall',3),put('brick_wall',4),
    put('glass_pane',0,0,2),put('pink_stained_glass_pane',1,0,2),put('iron_bars',1,0,3)]
  const {plan,file} = await compile({size,ops})
  const g = await decode(file)
  assert.match(at(g,0),/east=true/)
  assert.match(at(g,1),/in_wall=true/)
  assert.match(at(g,3),/east=low.*up=false.*west=low/)
  assert.match(at(g,1,0,2),/east=false.*south=true.*west=true/)
  assert.equal(block(at(g,1,0,2)).parts.length,3)
  const next = await decode((await compile({size,ops:[put('air',1),put('stone',3,1)]},plan)).file)
  assert.match(at(next,0),/east=false/)
  assert.match(at(next,3),/east=tall/)
})

test('inner and outer stair quarters respect half and adjacent runs', async () => {
  const center = put('oak_stairs',2,0,2)
  for (const [z,shape,volume] of [[1,'outer',.625],[3,'inner',.875]]) {
    for (const [f,side] of [['east','right'],['west','left']]) {
      const s = at(await grid(center,put(`brick_stairs[facing=${f}]`,2,0,z)),2,0,2)
      assert.ok(s.includes(`shape=${shape}_${side}`))
      assert.equal(block(s).parts.reduce((v,{lo,hi}) => v+hi.reduce((a,b,i) => a*(b-lo[i]),1),0),volume)
    }
  }
  assert.doesNotMatch(at(await grid(center,put('oak_stairs[facing=east,half=top]',2,0,1)),2,0,2),/shape/)
  assert.doesNotMatch(at(await grid(center,put('oak_stairs[facing=east]',2,0,1),put('oak_stairs',1,0,2)),2,0,2),/shape/)
})

test('lanterns hang from vertical chains and closed bottom trapdoors', async () => {
  const g = await grid(put('chain',0,2),put('lantern',0,1),
    put('chain[axis=y]',1,2),put('soul_lantern',1,1),
    put('oak_trapdoor[half=bottom,open=false]',2,2),put('lantern',2,1))
  for (const x of [0,1,2]) assert.match(at(g,x,1), /hanging=true/)
  for (const support of ['chain[axis=x]','oak_trapdoor[open=true]','oak_trapdoor[half=top]','air']) {
    await assert.rejects(grid(put(support,4,2,3),put('lantern',4,1,3)),
      /lantern at \(4, 1, 3\) needs a supporting block directly below or above/)
  }
  await assert.rejects(grid(put('chain',1,2),put('torch',1,1)), /supporting block directly below/)
})

test('wall attachments face outward and lanterns hang only on the ceiling side', async () => {
  const g = await grid(put('stone',0,1),put('ladder',1,1),put('wall_torch[facing=south]',0,1,1),
    put('stone',3,2),put('lantern',3,1),put('stone',4),put('soul_lantern[hanging=true]',4,1),put('torch',3,3))
  assert.match(at(g,1,1),/facing=east/)
  assert.equal(block(at(g,0,1,1)).parts[0].lo[2],0)
  assert.match(at(g,3,1),/hanging=true/)
  assert.match(at(g,4,1),/hanging=false/)
  assert.equal(block(at(g,3,1)).parts.at(-1).hi[1],1)
  for (const light of ['torch','lantern']) await assert.rejects(grid(put(light,1,1)), /supporting/)
  await assert.rejects(grid(put('wall_torch',1)), /backing/)
})
