import { writeFile, readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { read } from 'nbtify'
import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { simulate } from '../src/fluids.ts'

const ops = []
function fill(name, x, y, z, X = x, Y = y, Z = z) {
  ops.push(['fill', name, x, y, z, X, Y, Z])
}
fill('deepslate_tiles', 0, 0, 0, 20, 1, 12)
fill('smooth_stone', 1, 1, 1, 19, 1, 11)
fill('stone_bricks', 0, 2, 0, 20, 2, 12)
fill('air', 1, 2, 1, 19, 2, 11)
for (const x of [0, 20]) for (const z of [0, 12]) fill('sea_lantern', x, 2, z)
for (const [x, kind, wall] of [[5, 'water', 'dark_prismarine'], [15, 'lava', 'polished_blackstone_bricks']]) {
  fill(wall, x - 2, 2, 1, x + 2, 6, 3)
  fill('quartz_block', x - 2, 6, 1, x + 2, 6, 3)
  fill(kind, x - 1, 6, 3, x + 1, 6, 3)
  fill('floating_' + kind, x - 1, 7, 9, x + 1, 8, 10)
}
fill('lava', 10, 2, 6, 10, 2, 8)
const { file } = await compile({ size: [21, 10, 13], ops })
const path = 'outputs/Twin Falls.schem'
await writeFile(path, new Uint8Array(await file.arrayBuffer()))
const bytes = await readFile(path)
const { data: { Schematic: s } } = await read(bytes)
const names = Object.fromEntries(Object.entries(s.Blocks.Palette).map(([name, id]) => [Number(id), name]))
const coords = {}
for (const [i, id] of s.Blocks.Data.entries()) {
  const name = names[id]
  if (/:(water|lava|barrier)$/.test(name))
    (coords[name] ??= []).push([i % 21, Math.floor(i / 273), Math.floor(i / 21) % 13])
}
const at = (x, y, z) => names[s.Blocks.Data[x + 21 * (z + 13 * y)]]
for (const x of [5, 15]) {
  assert.equal(at(x, 6, 9), 'minecraft:barrier')
  assert.equal(at(x, 5, 3), x === 5 ? 'minecraft:dark_prismarine' : 'minecraft:polished_blackstone_bricks')
  for (let y = 2; y <= 6; y++) assert.equal(at(x, y, 4), 'minecraft:air')
}
console.log('Sponge', Number(s.Version), 'size', +s.Width, +s.Height, +s.Length, 'palette', names)
console.log('XYZ placements:', JSON.stringify(coords))
console.log('Open paths verified: x=5 and 15, y=2..6, z=4. Terrain below sources intact.')
const sim = simulate(await decode(file))
for (let i = 1; i <= 60; i++) {
  sim.step()
  if ([1, 6, 12, 24, 36, 60].includes(i)) {
    const counts = {}
    for (const id of sim.world.ids) {
      const name = sim.world.palette[id].split('[')[0]
      if (/^(water|lava|obsidian|cobblestone|stone|barrier)$/.test(name)) counts[name] = (counts[name] ?? 0) + 1
    }
    console.log('Preview only, tick', i, counts)
  }
}
