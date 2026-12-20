import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { exterior, ghostExterior } from '../src/xray.ts'

const at = (x, y, z) => x + 7 * (z + 7 * y)
function room() {
  const ids = new Uint16Array(7 * 7 * 5)
  for (let x = 0; x < 7; x++) for (let z = 0; z < 7; z++) for (let y = 0; y < 5; y++) {
    if (!x || !z || !y || x === 6 || z === 6 || y === 4) ids[at(x, y, z)] = 1
  }
  ids[at(3, 1, 3)] = 1
  ids[at(0, 2, 3)] = 2
  return { width: 7, height: 5, length: 7, palette: ['air', 'stone', 'glass'], ids }
}

test('walls, glass and roof fade without flooding a doorway or open courtyard', () => {
  const world = room()
  for (const open of [false, true]) {
    if (open) {
      world.ids.fill(0, at(0, 4, 0))
      world.ids[at(3, 1, 0)] = 0
    }
    const mask = exterior(world)
    assert.equal(mask[at(0, 2, 3)], 1)
    assert.equal(mask[at(6, 1, 3)], 1)
    assert.equal(mask[at(3, 4, 3)], Number(!open))
    assert.equal(mask[at(3, 1, 3)], 0)
    assert.equal(mask[at(3, 0, 3)], 0)
  }
})

test('repeated toggles restore indices and materials without changing schematic or water', () => {
  const world = room(), before = structuredClone(world)
  const model = new T.Group(), material = new T.MeshStandardMaterial(), water = new T.MeshStandardMaterial()
  const g = new T.PlaneGeometry(1, 1).translate(0, -1, -2.5)
  const wall = new T.Mesh(g, material), pool = new T.Mesh(g.clone(), water)
  model.add(wall, pool)
  const toggle = ghostExterior(model, water), indices = g.index.array.slice()
  for (let i = 0; i < 3; i++) {
    toggle(world)
    assert.equal(g.groups[1].count, 6)
    assert.equal(wall.material[1].depthWrite, false)
    assert.equal(pool.material, water)
    assert.deepEqual(world, before)
    toggle()
    assert.equal(wall.material, material)
    assert.deepEqual(g.index.array, indices)
    assert.deepEqual(g.groups, [])
    assert.deepEqual(world, before)
  }
})
