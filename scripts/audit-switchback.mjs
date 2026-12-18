// Independent of the generator, viewer, schematic decoder and redstone simulator.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { read } from 'nbtify'
const bytes = await readFile(process.argv[2] ?? 'outputs/redstone/Switchback.schem')
const {
  data: { Schematic: s },
} = await read(gunzipSync(bytes), {
  endian: 'big',
  compression: null,
  rootName: true,
  bedrockLevel: false,
})
assert.equal(+s.Version, 3)
assert.equal(+s.DataVersion, 3955)
assert.deepEqual([+s.Width, +s.Height, +s.Length], [14, 12, 14])
const palette = Object.entries(s.Blocks.Palette)
assert.ok(
  palette.length < 128 &&
    palette.every(([b]) => b.startsWith('minecraft:') && !b.includes('command_block')),
)
assert.equal(s.Blocks.BlockEntities.length, 0)
const states = Object.fromEntries(palette.map(([state, id]) => [+id, state.slice(10)]))
const cells = Array.from(s.Blocks.Data, (id) => states[id])
assert.equal(cells.length, 14 * 12 * 14)
assert.ok(cells.every(Boolean))
const at = (x, y, z) => cells[x + 14 * (z + 14 * y)]
const check = (x, y, z, b, ...props) => {
  const state = at(x, y, z)
  assert.equal(state.split('[')[0], b, `${x},${y},${z}: ${state} vs ${b}`)
  for (const p of props)
    assert.ok(
      state
        .slice(state.indexOf('[') + 1, -1)
        .split(',')
        .includes(p),
      `${state} must have ${p}`,
    )
}
check(6, 5, 4, 'stone_button', 'face=floor', 'powered=false')
check(6, 3, 4, 'stone_button', 'face=ceiling', 'powered=false')
check(6, 4, 4, 'waxed_copper_bulb', 'lit=true', 'powered=false')
check(6, 4, 3, 'comparator', 'facing=south', 'mode=compare', 'powered=true')
check(6, 3, 3, 'stone_bricks')
for (let x = 2; x <= 11; x++) {
  check(
    x,
    4,
    2,
    'redstone_wire',
    'power=' + (15 - Math.abs(x - 6)),
    ...(x > 2 ? ['west=side'] : []),
    ...(x < 11 ? ['east=side'] : []),
    ...([2, 6, 11].includes(x) ? ['south=side'] : []),
  )
  check(x, 3, 2, 'stone_bricks')
}
for (const [x, step, input, output] of [
  [2, 1, 'west', 'east'],
  [11, -1, 'east', 'west'],
]) {
  for (let z = 3; z <= 11; z++) {
    const strength = 15 - Math.abs(x - 6) - (z - 2)
    assert.ok(strength > 0)
    check(
      x,
      4,
      z,
      'redstone_wire',
      'power=' + strength,
      'north=side',
      ...(z < 11 ? ['south=side'] : []),
      ...(z >= 6 ? [output + '=side'] : []),
    )
    check(x, 3, z, 'stone_bricks')
    if (z < 6) continue
    check(x + step, 3, z, 'stone_bricks')
    check(x + step, 4, z, 'repeater', 'facing=' + input, 'delay=2', 'powered=true', 'locked=false')
    check(x + 2 * step, 4, z, 'sticky_piston', 'facing=' + output, 'extended=true')
    check(x + 3 * step, 4, z, 'piston_head', 'facing=' + output, 'type=sticky')
    check(x + 4 * step, 4, z, 'oak_planks')
    for (const y of [5, 6]) check(x + 4 * step, y, z, 'air')
  }
}
for (let y = 1; y <= 4; y++) check(7, y, 9 - y, 'oak_stairs', 'facing=north')
for (let z = 4; z <= 11; z++) for (const y of [1, 2]) check(6, y, z, 'air')
console.log('SHA-256', createHash('sha256').update(bytes).digest('hex'))
console.log(
  'PASS: Sponge v3 / Java DataVersion 3955; 14×12×14; vanilla palette, no command blocks or block entities.',
)
console.log(
  'PASS: floor and ceiling buttons share a lit copper bulb, comparator faces its input, both dust branches supported, minimum power 1.',
)
console.log(
  'PASS: 12 matched two-tick repeaters, sticky bases and heads face 12 oak blocks with headroom. Four stair levels and cellar corridor clear.',
)
console.log('Static NBT audit only. No in-game execution or WorldEdit paste was performed.')
