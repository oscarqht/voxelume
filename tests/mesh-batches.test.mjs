import test from 'node:test'
import assert from 'node:assert/strict'
import { mesh, stride } from '../src/mesh.ts'

// Each isolated cube contributes six quads. Stone next to glass hides one
// glass face at a time, letting us exercise odd as well as even totals.
function batches(count, hidden) {
  const width = 160, length = 160
  const ids = new Uint16Array(width * length)
  for (let i = 0; i < count; i++) {
    const x = 1 + 2 * (i % 80), z = 1 + 2 * Math.floor(i / 80)
    ids[x + width * z] = 1
  }
  for (let i = 0; i < hidden; i++) ids[1 + 2 * i] = 2
  const palette = ['air', hidden ? 'glass' : 'stone', 'stone']
  return mesh({ width, length, height: 1, ids, palette })
    .filter(batch => batch.group === (hidden ? 1 : 0))
    .map(batch => batch.vertices.length / (4 * stride))
}

for (const hidden of [3, 2, 1]) {
  const faces = 2731 * 6 - hidden
  test(`${faces} glass quads avoid the Uint16 primitive restart index`, () => {
    assert.deepEqual(batches(2731, hidden), faces === 16383 ? [16383] : [16383, faces - 16383])
  })
}

test('opaque quads survive multiple full batches and a partial tail', () => {
  assert.deepEqual(batches(5462, 0), [16383, 16383, 6])
})
