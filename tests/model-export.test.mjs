import test from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync, strFromU8 } from 'fflate'
import { preparePrint, printFile } from '../src/print-model.ts'

function prepare(ids, width = ids.length) {
  return preparePrint({
    width,
    length: 1,
    ids: new Uint16Array(ids),
    palette: ['air', 'stone', 'oak_stairs[facing=north]', 'oak_slab', 'glass', 'water', 'barrier'],
  })
}

test('print union removes shared faces and retains closed partial blocks', () => {
  assert.equal(prepare([1, 4]).faces.length, 20)
  const m = prepare([1, 2, 3, 4])
  assert.equal(m.components, 1)
  assert.equal(m.thin, 0.5)
  const edges = new Set()
  let volume = 0
  for (const [a, b, c] of m.faces) {
    volume += m.points[a].dot(m.points[b].clone().cross(m.points[c])) / 6
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      assert(!edges.has(`${p}-${q}`))
      edges.add(`${p}-${q}`)
    }
  }
  assert(Math.abs(volume - 3.25) < 1e-6)
  for (const e of edges) assert(edges.has(e.split('-').reverse().join('-')))
})

test('warn on disconnected, dropped and non-manifold details', () => {
  const m = prepare([1, 5, 6, 1])
  assert.equal(m.components, 2)
  assert.match(m.warnings.join(' '), /omitted/)
  assert.match(prepare([1, 0, 0, 1], 2).warnings.join(' '), /Non-manifold/)
  assert.throws(() => prepare([5, 6]), /No solid/)
})

test('3MF has standard color resources and STL contains only scaled geometry', () => {
  const m = prepare([1, 4])
  const files = unzipSync(printFile(m, 5, false))
  const xml = strFromU8(files['3D/3dmodel.model'])
  assert.match(xml, /unit="millimeter"/)
  assert.match(xml, /x="10"/)
  assert.equal(xml.match(/<m:color /g).length, 2)
  const bytes = printFile(m, 5, true)
  assert.equal(bytes.length, 84 + 50 * 20)
  const view = new DataView(bytes.buffer)
  assert.equal(view.getUint32(80, true), 20)
  const xs = []
  for (let i = 84; i < bytes.length; i += 50) {
    for (let j = 12; j < 48; j += 12) xs.push(view.getFloat32(i + j, true))
    assert.equal(view.getUint16(i + 48, true), 0)
  }
  assert.equal(Math.max(...xs), 10)
})
