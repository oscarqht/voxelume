import test from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { simulate } from '../src/fluids.ts'
import { mesh, stride } from '../src/mesh.ts'
import { player } from '../src/movement.ts'

const cell = (name, x, y = 0, z = 0) => ['fill', name, x, y, z, x, y, z]
const build = async (size, ...ops) => decode((await compile({ size, ops })).file)
const at = (s, x, y = 0, z = 0) => s.palette[s.ids[x + s.width * (z + y * s.length)]]

test('floating sources share barriers, respect terrain and outlets, and coexist with falls', async () => {
  const s = await build([9, 5, 5], cell('floating_water', 2, 3, 2), cell('floating_water', 3, 3, 2),
    cell('stone', 1, 3, 2), cell('air', 4, 3, 2), cell('minecraft:lava', 7, 3, 2))
  assert.equal(at(s, 1, 3, 2), 'stone')
  assert.equal(at(s, 2, 3, 2), 'water')
  assert.equal(at(s, 2, 4, 2), 'air')
  assert.equal(at(s, 4, 3, 2), 'air')
  assert.equal(at(s, 7, 2, 2), 'air')
  assert.equal(s.ids.filter(id => s.palette[id] === 'barrier').length, 6)
  assert.equal(s.count, 4)
})

test('barriers prevent flow and support a player without rendering or hiding source faces', async () => {
  const s = await build([5, 6, 5], cell('floating_lava', 2, 2, 2))
  assert.equal(mesh(s)[0].vertices.length, 24 * stride)
  const sim = simulate(s)
  for (let i = 0; i < 12; i++) assert.equal(sim.step(), false)
  const p = player({ ...s, spawn: { x: 2.5, y: 4, z: 2.5 } })
  p.land()
  assert.equal(p.pos.y, 2)
})

test('falls precede lateral flow; lava advances every sixth tick; original survives', async () => {
  const s = await build([21, 2, 1], cell('water', 0, 1), cell('lava', 20, 1))
  const original = structuredClone(s), sim = simulate(s)
  sim.step()
  assert.equal(at(sim.world, 0), 'water[level=8]')
  assert.equal(at(sim.world, 1, 1), 'air')
  assert.equal(at(sim.world, 20), 'air')
  for (let i = 1; i < 36; i++) sim.step()
  assert.equal(at(sim.world, 7), 'water[level=7]')
  assert.equal(at(sim.world, 8), 'air')
  assert.equal(at(sim.world, 17), 'lava[level=6]')
  assert.equal(at(sim.world, 16), 'air')
  assert.deepEqual(s, original)
})

test('source, flowing and descending lava react differently', async () => {
  for (const [name, result] of [['lava', 'obsidian'], ['lava[level=2]', 'cobblestone']]) {
    const sim = simulate(await build([2, 1, 1], cell(name, 0), cell('water', 1)))
    sim.step()
    assert.equal(at(sim.world, 0), result)
  }
  const sim = simulate(await build([1, 2, 1], cell('lava', 0, 1), cell('water', 0)))
  for (let i = 0; i < 6; i++) sim.step()
  assert.equal(at(sim.world, 0), 'stone')
})

test('dry models and oversized previews skip simulation', async () => {
  assert.equal(simulate(await build([1, 1, 1], cell('stone', 0))), undefined)
  assert.equal(simulate(await build([70, 70, 70], cell('water', 0))), undefined)
})
