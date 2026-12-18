import test from 'node:test'
import assert from 'node:assert/strict'
import { Color, Group } from 'three'
import { mesh, stride } from '../src/mesh.ts'
import { fallingLeaves } from '../src/leaves.ts'

test('low foliage sways without particles, with shared corners pinned against logs', () => {
  const world = { width: 2, length: 1, height: 1, palette: ['air', 'oak_log', 'oak_leaves'], ids: Uint16Array.of(1, 2) }
  assert.equal(fallingLeaves(world), undefined)
  const [batch] = mesh(world)
  assert.ok(batch.wind)
  const v = batch.vertices
  for (let i = 0; i < v.length; i += stride) assert.equal(v[i + 13], Number(v[i] > 0))
  world.ids[1] = 1
  assert.ok(mesh(world).every(batch => !batch.wind))
})

function grove(width = 1) {
  const layer = width * width
  const ids = new Uint16Array(layer * 8)
  ids.fill(1, 0, layer)
  ids.fill(2, layer * 6)
  return { width, length: width, height: 8, ids, palette: ['air', 'stone', 'cherry_leaves'] }
}

test('no particles without foliage or room below the canopy', () => {
  const world = grove()
  world.ids[5] = 1
  assert.equal(fallingLeaves(world), undefined)
  world.ids.fill(0)
  assert.equal(fallingLeaves(world), undefined)
  world.palette.pop()
  assert.equal(fallingLeaves(world), undefined)
})

test('leaves match the exposed block, fade above ground and dispose without editing voxels', () => {
  const world = grove()
  const before = world.ids.slice()
  const { mesh, update, dispose } = fallingLeaves(world)
  const scene = new Group().add(mesh)
  const tint = mesh.geometry.getAttribute('color')
  const data = mesh.instanceMatrix.array
  let fading = false, falling = false
  for (let i = 0; i < 600; i++) {
    const last = data[13]
    update(1 / 30)
    for (let j = 0; j < mesh.count; j++) {
      const y = data[16 * j + 13]
      assert.ok(y >= -3 && y <= 2)
      assert.equal(new Color().fromBufferAttribute(tint, j).getHex(), 0xffabd2)
      if (y < -2.5 && tint.getW(j) < .76) fading = true
      if (!j && y < last && last - y < .05) falling = true
    }
  }
  assert.ok(fading && falling)
  let disposed = 0
  for (const resource of [mesh, mesh.geometry, mesh.material]) resource.addEventListener('dispose', () => disposed++)
  dispose()
  assert.equal(disposed, 3)
  assert.equal(scene.children.length, 0)
  assert.deepEqual(world.ids, before)
})

test('dense canopy reuses a single bounded instance buffer', () => {
  const { mesh, update, dispose } = fallingLeaves(grove(256))
  const buffer = mesh.instanceMatrix.array
  assert.equal(mesh.count, 128)
  const start = performance.now()
  for (let i = 0; i < 900; i++) {
    update(1 / 30)
    assert.ok(mesh.count > 0 && mesh.count <= 128)
  }
  console.log(`65536 canopy columns: 900 CPU updates in ${(performance.now() - start).toFixed(1)} ms`)
  assert.equal(mesh.instanceMatrix.array, buffer)
  dispose()
})
