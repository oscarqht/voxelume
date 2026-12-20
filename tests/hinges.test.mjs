import test from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Vector3, InterleavedBuffer } from 'three'
import { block } from '../src/blocks.ts'
import { hinges, swing } from '../src/hinges.ts'
import { mesh, stride } from '../src/mesh.ts'
import { player } from '../src/movement.ts'

const bounds = part => new Box3(new Vector3(...part.lo), new Vector3(...part.hi))
test('swing endpoints match collision shapes in all directions, including initially open blocks', () => {
  for (const facing of ['north','east','south','west'])
    for (const kind of ['oak_door[hinge=left','iron_door[hinge=right','copper_trapdoor[half=top',
      'iron_trapdoor[half=bottom','spruce_fence_gate[in_wall=true','bamboo_fence_gate[in_wall=false'])
      for (const open of [true,false]) {
        const state = `${kind},facing=${facing},open=${open}]`
        const end = block(state.replace(`open=${open}`, `open=${!open}`)).parts
        block(state).parts.forEach((part, i) => {
          const actual = bounds(part).applyMatrix4(swing(state, i, 1)), expected = bounds(end[i])
          assert.ok(actual.min.distanceTo(expected.min) + actual.max.distanceTo(expected.max) < 1e-6, state)
        })
      }
})
function fixture(name) {
  const ids = new Uint16Array(24), spawn = { x: .5, y: 0, z: 4.5 }
  const palette = ['air', `${name}[half=lower,open=false]`, `${name}[half=upper,open=false]`, 'stone']
  ids[2] = 1
  if (name.endsWith('_door')) ids[10] = 2
  const world = { ids, palette, width: 1, length: 8, height: 3, spawn }
  const body = player(world), session = hinges(world, body.overrides)
  return { world, body, session, spawn }
}
for (const name of ['iron_door','cherry_fence_gate']) test(`${name}: passage, safe closing and restored obstruction`, () => {
  const { body, session, spawn } = fixture(name)
  const walk = () => { for (let n=0; n<60; n++) body.walk(0,-.05) }
  walk()
  assert.ok(body.pos.z > 2.7)
  body.reset()
  assert.ok(session.toggle(2, spawn))
  assert.ok(!session.toggle(2, spawn))
  session.step(.2, spawn)
  if (name === 'iron_door') assert.ok(session.open(10))
  walk()
  assert.ok(body.pos.z < 2)
  const inside = { ...spawn, z: 2.75 }
  assert.ok(!session.toggle(2, inside))
  assert.ok(session.toggle(2, spawn))
  session.step(.2, inside)
  assert.ok(session.open(2))
  body.reset()
  session.toggle(2, spawn)
  session.step(.2, spawn)
  walk()
  assert.ok(body.pos.z > 2.7)
})
test('trapdoor supports feet, releases them, and restores support', () => {
  const { body, session, spawn } = fixture('iron_trapdoor')
  const fall = () => body.move({ right:0, forward:0, lift:0 },0,.6,false)
  body.place({ ...spawn, z:2.5, y:1 })
  fall()
  assert.equal(body.pos.y,3/16)
  session.toggle(2,body.pos)
  session.step(.2,body.pos)
  fall()
  assert.equal(body.pos.y,0)
  assert.ok(!session.toggle(2,body.pos))
  session.toggle(2,spawn)
  session.step(.2,spawn)
  body.place({ ...spawn, z:2.5, y:1 })
  fall()
  assert.equal(body.pos.y,3/16)
})
test('nearest visible panel only; reload and visual export inputs stay original', () => {
  const { session, world, spawn } = fixture('iron_door')
  const aim = new Vector3(0,0,-1)
  assert.equal(session.target(spawn,aim),10)
  assert.equal(session.target({ ...spawn,z:7 },aim),undefined)
  world.ids[11] = 3
  assert.equal(session.target(spawn,aim),undefined)
  world.ids[11] = 0
  const batches = mesh(world), original = structuredClone({ world,batches })
  const buffers = batches.map(b => new InterleavedBuffer(b.vertices.slice(),stride))
  session.bind(batches,buffers)
  session.toggle(10,spawn)
  session.step(.1,spawn)
  assert.notDeepEqual(buffers[0].array,batches[0].vertices)
  session.step(.1,spawn)
  assert.ok(session.open(2))
  assert.deepEqual({ world,batches },original)
  assert.ok(!hinges(world,new Map()).open(2))
})
