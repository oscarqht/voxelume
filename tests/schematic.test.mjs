import test from 'node:test'
import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { write, Int16, Int32 } from 'nbtify'
import { decode } from '../src/schematic.ts'
import { placementGuide, relativeBounds } from '../src/placement.ts'
import { mesh, stride } from '../src/mesh.ts'

async function sample(version, compression, bytes = [5, 129, 1, 129, 1], width = 3, tags = {}) {
  const Palette = { 'minecraft:air': new Int32(5), 'minecraft:oak_planks': new Int32(129) }
  const size = {
    ...tags,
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

for (const version of [1, 2, 3]) {
  test(`WorldEdit v${version}: player is at clipboard origin, independent of source coordinates`, async () => {
    const Metadata = {
      WEOffsetX: new Int32(-5), WEOffsetY: new Int32(-2), WEOffsetZ: new Int32(3),
      WorldEdit: { Origin: Int32Array.of(920, 64, -1240) },
    }
    const Offset = version === 3 ? Int32Array.of(4, 6, -8) : Int32Array.of(915, 62, -1237)
    const s = await decode(await sample(version, null, undefined, 3, { Metadata, Offset }))
    const guide = placementGuide(s)
    assert.equal(s.defaultOffset, false)
    assert.deepEqual(s.pasteOffset, version === 3 ? [4, 6, -8] : [-5, -2, 3])
    assert.deepEqual(guide.feet.toArray(), version === 3 ? [-5, -6.5, 8] : [4, 1.5, -3])
    // The first X cell is air. Exclude it without shifting the player.
    assert.deepEqual(guide.corners[0].toArray(), [-0.5, -0.5, -0.5])
    assert.deepEqual(guide.corners[7].toArray(), [1.5, 0.5, 0.5])
    assert.deepEqual(guide.ranges[0], version === 3 ? [5, 6] : [-4, -3])
  })
}

test('Missing offsets use the WorldEdit corner default; corrupt ones do not invent an origin', async () => {
  const s = await decode(await sample(2, null, undefined, 3, { Offset: Int32Array.of(80, 95, -112) }))
  assert.equal(s.defaultOffset, true)
  assert.deepEqual(placementGuide(s).feet.toArray(), [-1, -0.5, 0])
  for (const [v, tags] of [[2, { Metadata: { WEOffsetX: new Int32(3) } }], [3, { Offset: Int32Array.of(3) }]]) {
    const guide = placementGuide(await decode(await sample(v, null, undefined, 3, tags)))
    assert.equal(guide.feet, undefined)
    assert.match(guide.warning, /unavailable/)
  }
})

test('An occupied head block warns without moving the reference player', async () => {
  const guide = placementGuide(await decode(await sample(3, null, undefined, 3, {
    Offset: Int32Array.of(-1, 1, 0),
  })))
  assert.deepEqual(guide.feet.toArray(), [0, -1.5, 0])
  assert.match(guide.warning, /overlaps/)
})

test('Occupied guides follow edits inside an unchanged padded volume', () => {
  const ids = new Uint16Array(8 * 319 * 6)
  const model = { width: 8, height: 319, length: 6, ids, pasteOffset: [-4, 3, -2] }
  const low = 2 * 8 + 1, high = (259 * 6 + 4) * 8 + 5
  ids[low] = ids[high] = 1
  const original = structuredClone(model)
  const guide = placementGuide(model)
  assert.deepEqual(guide.dimensions, [5, 260, 3])
  assert.deepEqual(guide.ranges, [[-3, 1], [3, 262], [0, 2]])
  assert.deepEqual(guide.corners[0].toArray(), [-3, -159.5, -1])
  assert.deepEqual(guide.corners[7].toArray(), [2, 100.5, 2])
  assert.deepEqual(model, original)
  ids[low] = 0
  assert.deepEqual(placementGuide(model).dimensions, [1, 1, 1])
  assert.deepEqual(placementGuide(model).ranges, [[1, 1], [262, 262], [2, 2]])
  ids[0] = 1
  assert.deepEqual(placementGuide(model).dimensions, [6, 260, 5])
  ids.fill(0)
  const empty = placementGuide(model)
  assert.deepEqual(empty.dimensions, [0, 0, 0])
  assert.deepEqual(empty.corners, [])
  assert.equal(empty.ranges, undefined)
})

test('Facing only changes the way fixed world offsets are described', () => {
  const ranges = [[-3, 5], [-1, 12], [-10, -4]]
  assert.equal(relativeBounds(ranges, 0), '4–10 ahead · 3 left to 5 right')
  assert.equal(relativeBounds(ranges, 1), '3 behind to 5 ahead · 4–10 left')
  assert.equal(relativeBounds(ranges, 2), '4–10 behind · 5 left to 3 right')
  assert.equal(relativeBounds(ranges, 3), '5 behind to 3 ahead · 4–10 right')
  assert.deepEqual(ranges, [[-3, 5], [-1, 12], [-10, -4]])
})
