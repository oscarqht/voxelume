import test from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Vector3 } from 'three'
import { read, write } from 'nbtify'
import { compile } from '../src/generation.ts'
import { decode, editCreatures } from '../src/schematic.ts'
import { species, heights } from '../src/creatures.ts'
import { miniature } from '../src/creature-model.ts'

const size = [14, 5, 8],
  ops = [['fill', 'grass_block', 0, 0, 0, 13, 0, 7]]
const creatures = species.map((type, i) => ({ type, x: 1.5 + i, y: 1, z: 3.25, yaw: i * 22.5 - 90 }))
const clean = (grid) => grid.creatures.map(({ source, ...c }) => c)

test('all creature poses survive library JSON, compile, decode, refinement and removal', async () => {
  const { plan } = await compile({ size, ops, creatures })
  const saved = await compile(JSON.parse(JSON.stringify(plan)))
  assert.deepEqual(clean(await decode(saved.file)), creatures)
  const next = await compile({ size, ops: [['fill', 'stone', 0, 1, 0, 0, 1, 0]] }, saved.plan)
  assert.deepEqual(clean(await decode(next.file)), creatures)
  assert.equal(
    (await decode((await compile({ size, ops: [], creatures: [] }, next.plan)).file)).creatures,
    undefined,
  )
  for (const type of species) {
    const mesh = miniature(type)
    mesh.computeBoundingBox()
    assert.ok(Math.abs(mesh.boundingBox.max.y - heights[type]) < 0.001)
    assert.ok(Math.abs(mesh.boundingBox.min.y) < 1e-6)
    mesh.dispose()
  }
})

test('manual edit preserves unrelated records, typed block data and custom fields', async () => {
  const { file } = await compile({ size, ops, creatures })
  const root = await read(new Uint8Array(await file.arrayBuffer()))
  const s = root.data.Schematic
  s.Entities[1].Data.CustomName = 'Daisy'
  s.Entities.push({ Id: 'minecraft:boat', Pos: [1, 1, 1] }, { Id: 'minecraft:cow', Pos: [2] })
  const original = new Blob([await write(root)])
  const grid = await decode(original)
  assert.equal(grid.creatures.length, 12)
  const list = grid.creatures.slice(1)
  list[0].yaw = -45
  list.push({ ...creatures[0], x: 1.75 })
  const edited = await editCreatures(original, grid, list)
  const after = (await read(new Uint8Array(await edited.arrayBuffer()))).data.Schematic
  assert.deepEqual(after.Blocks, s.Blocks)
  assert.equal(after.Entities[0].Data.CustomName, 'Daisy')
  assert.deepEqual(after.Entities.slice(-3, -1), s.Entities.slice(-2))
  assert.deepEqual(
    clean(await decode(edited)),
    list.map(({ source, ...c }) => c),
  )
})

test('bad AI placements fail safely and floating feet settle on the floor', async () => {
  for (const bad of [{ type: 'boat' }, { x: -1 }, { yaw: NaN }, { z: 8 }])
    await assert.rejects(compile({ size, ops, creatures: [{ ...creatures[0], ...bad }] }), /Invalid creature/)
  const { plan } = await compile({ size, ops, creatures: [{ ...creatures[0], y: 4 }] })
  assert.equal(plan.creatures[0].y, 1)
})

test('different creature colors never share overlapping outward faces', () => {
  const conflicts = []
  for (const type of species) {
    const mesh = miniature(type)
    const { position, color } = mesh.attributes
    const boxes = []
    // Each merged BoxGeometry has six four-vertex faces.
    for (let i = 0; i < position.count; i += 24) {
      const bounds = new Box3()
      for (let j = i; j < i + 24; j++) bounds.expandByPoint(new Vector3().fromBufferAttribute(position, j))
      const tint = new Vector3().fromBufferAttribute(color, i)
      for (const other of boxes) {
        if (tint.equals(other.tint)) continue
        const overlap = bounds.clone().intersect(other.bounds).getSize(new Vector3())
        if (Math.min(overlap.x, overlap.y, overlap.z) < 1e-6) continue
        for (const side of ['min', 'max']) {
          for (const axis of ['x', 'y', 'z']) {
            if (Math.abs(bounds[side][axis] - other.bounds[side][axis]) < 1e-6)
              conflicts.push(`${type} ${other.id}/${boxes.length} ${side}.${axis}`)
          }
        }
      }
      boxes.push({ bounds, tint, id: boxes.length })
    }
    mesh.dispose()
  }
  assert.deepEqual(conflicts, [])
})
