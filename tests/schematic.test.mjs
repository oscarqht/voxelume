import test from 'node:test'
import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { write, Int16, Int32 } from 'nbtify'
import { decode } from '../src/schematic.ts'
import { mesh, stride } from '../src/mesh.ts'

async function sample(version, compression, bytes = [5, 129, 1, 129, 1], width = 3) {
  const Palette = { 'minecraft:air': new Int32(5), 'minecraft:oak_planks': new Int32(129) }
  const size = {
    Width: new Int16(width),
    Height: new Int16(1),
    Length: new Int16(1),
    Version: new Int32(version),
  }
  const Data = Int8Array.from(bytes)
  const root =
    version === 3
      ? { Schematic: { ...size, Blocks: { Palette, Data } } }
      : { ...size, Palette, BlockData: Data }
  return new Blob([await write(root, { rootName: version === 3 ? '' : 'Schematic', compression })])
}
for (const [v, c] of [
  [1, null],
  [2, 'deflate'],
  [3, 'gzip'],
])
  test(`Sponge ${v}: sparse palette and multibyte VarInts`, async () => {
    const s = await decode(await sample(v, c))
    assert.equal(s.count, 2)
    assert.deepEqual([...s.ids], [0, 1, 1])
    assert.equal(s.palette[1], 'oak_planks')
    const batch = mesh(s)[0].vertices
    assert.equal(batch.length / stride, 40)
    assert.ok(batch.every(Number.isFinite))
  })
test('Reject broken and oversized schematics', async () => {
  for (const [bytes, w, reason] of [
    [[5, 129], 2, /Truncated/],
    [[5, 2], 2, /unknown/],
    [[5], 1, /no visible/],
    [[5, 5], 1, /dimensions/],
  ]) {
    await assert.rejects(decode(await sample(2, null, bytes, w)), reason)
  }
  await assert.rejects(decode(new Blob(['not an NBT file'])))
  await assert.rejects(decode({ size: 34_000_000 }), /32 MB/)
})
test('Sakura Cottage has solids, glass, water, lights, occlusion and spill', async () => {
  const s = await decode(await openAsBlob('public/Sakura Cottage.schem'))
  assert.deepEqual([s.width, s.height, s.length, s.count], [46, 30, 33, 12425])
  const batches = mesh(s)
  assert.deepEqual([...new Set(batches.map((b) => b.group))], [0, 1, 2, 3])
  const solid = batches[0].vertices
  assert.ok(solid.some((v, i) => i % stride === 11 && v < 1))
  assert.ok(solid.some((v, i) => i % stride === 12 && v > 0))
})
