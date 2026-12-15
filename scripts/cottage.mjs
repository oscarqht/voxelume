// Original demo. Everything in the scene is serialized as ordinary block states.
import { write, Int16, Int32 } from 'nbtify'
import { writeFile } from 'node:fs/promises'
let seed = 1278
const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
const pick = (...list) => list[Math.floor(rand() * list.length)]
const blocks = new Map()
const key = (x, y, z) => `${x},${y},${z}`
function set(x, y, z, b) {
  if (b) blocks.set(key(x, y, z), b)
  else blocks.delete(key(x, y, z))
}
const get = (x, y, z) => blocks.get(key(x, y, z))
function box(x, y, z, x2, y2, z2, b) {
  for (let j = y; j <= y2; j++)
    for (let k = z; k <= z2; k++)
      for (let i = x; i <= x2; i++) set(i, j, k, typeof b === 'function' ? b(i, j, k) : b)
}
const stone = () => pick('stone', 'cobblestone', 'andesite', 'stone_bricks', 'mossy_cobblestone')
const beam = 'dark_oak_log',
  timber = 'spruce_log',
  floor = 'spruce_planks',
  plaster = 'white_terracotta',
  tile = 'deepslate_tiles',
  edge = 'polished_deepslate',
  oak = 'oak_planks',
  fence = 'spruce_fence',
  lamp = 'lantern',
  rock = 'stone_brick_slab',
  hedge = 'oak_leaves',
  grass = 'grass_block',
  pink = 'cherry_leaves'
// The ground surface is y=0. A shallow pool curls around the east edge.
for (let z = -16; z <= 16; z++)
  for (let x = -20; x <= 20; x++) {
    const r =
      (Math.abs(x / 20) ** 3.1 + Math.abs(z / 16) ** 3.1) ** (1 / 3.1) +
      0.021 * Math.sin(x + z * 0.4) +
      0.04 * rand()
    if (r > 1) continue
    const pond =
      Math.hypot((x - 13) / 8, (z - 8) / 8) + rand() * 0.14 < 1.05 && x + z > 12 && (x > 9 || z > 6)
    const bottom = -Math.round(3 + (1 - r) * 3 + rand() * 1.8)
    const top = pond ? -2 : (z < -9 && r < 0.88) || (x < -10 && z < 2 && r < 0.84) ? 1 : 0
    for (let y = bottom; y <= top; y++)
      set(
        x,
        y,
        z,
        y === top
          ? pond
            ? pick('clay', 'sand', 'gravel')
            : grass
          : y === top - 1 && rand() < 0.85
            ? 'dirt'
            : rand() < 0.28
              ? 'tuff'
              : stone(),
      )
    if (pond) box(x, -1, z, x, 0, z, 'water')
    if (!pond && r > 0.84 && rand() < 0.2)
      set(x, top + 1, z, pick('moss_carpet', 'moss_block', hedge, 'cobblestone_slab'))
  }
// Timber frame, raised stone footings and wraparound veranda.
box(-8, 1, -9, 8, 1, 6, stone)
box(-8, 2, -9, 8, 2, 6, floor)
for (let y = 3; y <= 9; y++) {
  for (const z of [-8, 4])
    for (let x = -7; x <= 7; x++) set(x, y, z, [3, 8, 9].includes(y) ? floor : plaster)
  for (const x of [-7, 7])
    for (let z = -8; z <= 4; z++) set(x, y, z, [3, 8, 9].includes(y) ? floor : plaster)
}
for (const z of [-8, 4]) for (const x of [-7, -3, 3, 7]) box(x, 2, z, x, 9, z, beam)
for (const x of [-7, 7]) for (const z of [-4, 0]) box(x, 2, z, x, 9, z, beam)
for (const z of [4, -8]) {
  for (const x of [-5, 5, 0]) {
    box(x - 1, 4, z, x + 1, 6, z, 'shroomlight')
    box(x - 1, 7, z, x + 1, 7, z, timber)
    box(
      x - 1,
      4,
      z + Math.sign(z),
      x + 1,
      6,
      z + Math.sign(z),
      'brown_stained_glass_pane[east=true,west=true]',
    )
  }
  for (let y = 10; y <= 17; y++) {
    const w = 17 - y
    box(-w, y, z, w, y, z, plaster)
    for (const x of [-w, 0, w]) set(x, y, z, beam)
  }
  box(-7, 9, z, 7, 9, z, beam)
  box(-4, 13, z, 4, 13, z, timber)
  for (const x of [-2, -1, 1, 2]) box(x, 10, z, x, 12, z, 'shroomlight')
  for (const x of [-3, 0, 3]) box(x, 9, z, x, 13, z, beam)
}
for (const x of [-7, 7])
  for (const z of [-6, -2, 2]) {
    box(x, 4, z - 1, x, 6, z + 1, 'shroomlight')
    box(
      x + Math.sign(x),
      4,
      z - 1,
      x + Math.sign(x),
      6,
      z + 1,
      'brown_stained_glass_pane[north=true,south=true]',
    )
  }
box(-2, 3, 4, 2, 7, 5, undefined)
for (const x of [-2, 2]) box(x, 3, 4, x, 8, 4, beam)
box(-1, 3, 4, 1, 6, 4, 'stripped_spruce_log')
box(-1, 6, 4, 1, 6, 4, 'ochre_froglight')
box(-2, 7, 4, 2, 7, 4, timber)
set(1, 4, 5, 'oak_button')
for (const x of [-8, -3, 3, 8]) {
  box(x, 2, 6, x, 7, 6, timber)
  set(x, 3, 6, 'stone_bricks')
  set(x, 7, 6, beam)
  set(x, 6, 7, lamp)
}
box(-9, 7, 6, 9, 7, 6, beam)
for (const x of [-8, 8]) for (const z of [-9, -5, -1, 3]) box(x, 3, z, x, 8, z, timber)
for (const x of [-7, -6, -5, -4, 4, 5, 6, 7]) set(x, 3, 6, fence)
for (let n = 0; n < 2; n++) box(-2, 2 - n, 7 + n, 2, 2 - n, 7 + n, 'spruce_stairs[facing=north]')
// Dark sweeping tiled roof with projecting eaves and ridge finials.
for (let x = -10; x <= 10; x++) {
  const d = Math.abs(x),
    y = 18 - Math.min(d, 9),
    facing = x < 0 ? 'east' : 'west'
  for (let z = -11; z <= 7; z++) {
    const lip = z === -11 || z === 7,
      corner = lip && d >= 9
    set(x, y - 1, z, lip ? timber : beam)
    if (d < 9) set(x, y - 2, z, lip ? beam : floor)
    set(
      x,
      y,
      z,
      d === 0 || corner
        ? edge
        : `${lip ? 'polished_deepslate' : 'deepslate_tile'}_stairs[facing=${facing}]`,
    )
    if (d === 0 || corner) set(x, y + 1, z, lip ? 'polished_deepslate' : 'deepslate_tile_slab')
    if (d === 10 && !lip) set(x, y, z, 'polished_deepslate_slab')
  }
}
for (const z of [-11, 7]) {
  set(0, 20, z, 'polished_deepslate_slab')
  set(0, 16, z, lamp)
  for (const x of [-9, 9]) set(x, 7, z, lamp)
}
// Loft balcony and smaller entrance gable.
box(-4, 9, 5, 4, 9, 6, floor)
box(-4, 10, 6, 4, 10, 6, fence)
for (const x of [-4, 4]) box(x, 10, 6, x, 12, 6, timber)
for (let x = -4; x <= 4; x++) {
  const y = 11 - Math.abs(x)
  box(x, y - 1, 6, x, y - 1, 8, beam)
  box(x, y, 6, x, y, 8, x === 0 ? tile : `deepslate_tile_stairs[facing=${x < 0 ? 'east' : 'west'}]`)
  if (Math.abs(x) < 3) box(x, 7, 7, x, y - 2, 7, oak)
}
set(0, 8, 8, lamp)
for (const x of [-3, 3]) {
  box(x, 1, 8, x, 5, 8, timber)
  set(x, 6, 8, beam)
  set(x, 5, 9, lamp)
}
box(3, 12, -6, 4, 19, -5, () => pick('bricks', 'bricks', 'granite'))
box(3, 20, -6, 4, 20, -5, 'stone_bricks')
box(3, 21, -6, 4, 21, -5, rock)
// Branching cherry trees, layered clusters of flowers, and hanging tendrils.
function cluster(x, y, z, w, h, d, b) {
  for (let i = -w; i <= w; i++)
    for (let j = -h; j <= h; j++)
      for (let k = -d; k <= d; k++) {
        if ((i / w) ** 2 + (j / h) ** 2 + (k / d) ** 2 > 0.78 + rand() * 0.5 || get(x + i, y + j, z + k))
          continue
        set(x + i, y + j, z + k, b)
        if (b === pink && j <= -h + 1 && rand() < 0.12) {
          for (let l = 1; l <= 1 + Math.floor(rand() * 3); l++) set(x + i, y + j - l, z + k, b)
        }
      }
}
function cherry(x, z, h, scale) {
  const trunk = 'cherry_log'
  box(x, 0, z, x + 1, h - 3, z + 1, trunk)
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4,
      len = (i === 6 ? 1 : 4 + rand() * 2) * scale,
      end = h + (i === 6 ? 3 : (i % 3) * 2 - 3)
    let bx = x,
      bz = z
    for (let k = 0; k <= 8; k++) {
      bx = x + Math.round((Math.cos(a) * len * k) / 8)
      bz = z + Math.round((Math.sin(a) * len * k) / 8)
      const by = Math.round(h - 7 + ((end - h + 7) * k) / 8)
      box(bx, by, bz, bx, by + 1, bz, trunk)
    }
    cluster(bx, end, bz, Math.round(5 * scale), Math.round(3 * scale), Math.round(4 * scale), pink)
  }
}
cherry(-14, 1, 14, 1)
cherry(13, -9, 12, 0.78)
for (const [x, z, h] of [
  [-10, -11, 13],
  [-15, -8, 10],
  [8, -12, 13],
  [16, -4, 8],
  [-15, 9, 6],
]) {
  box(x, 0, z, x, h, z, timber)
  for (let j = 3; j <= h + 1; j += 2) {
    const w = Math.ceil((h + 2 - j) * 0.28)
    cluster(x, j, z, w, 2, w, 'spruce_leaves')
  }
}
for (let z = 9; z <= 15; z++) {
  const x = -Math.floor((z - 8) * 0.68)
  for (let i = x - 2; i <= x + 2; i++)
    if (get(i, 0, z)) {
      set(i, 1, z, undefined)
      set(i, 0, z, pick('dirt_path', 'gravel', 'coarse_dirt', 'stone_bricks'))
    }
}
for (let x = -19; x < 20; x++)
  for (let z = -14; z <= 15; z++) {
    if (get(x, 0, z) === 'water' && rand() < 0.075) set(x, 1, z, 'lily_pad')
    const y = get(x, 1, z) === grass ? 2 : 1
    if (get(x, y - 1, z) !== grass || get(x, y, z) || (Math.abs(x) < 9 && z <= 6 && z >= -9)) continue
    if (rand() < 0.15 && (Math.abs(x) > 8 || z < 10)) {
      const b = pick(hedge, hedge, 'azalea_leaves', 'flowering_azalea_leaves', 'moss_block', stone())
      cluster(x, y, z, 1, rand() < 0.25 ? 2 : 1, 1, b)
    } else if (rand() < 0.42)
      set(
        x,
        y,
        z,
        pick('poppy', 'allium', 'dandelion', 'oxeye_daisy', 'short_grass', 'short_grass', 'pink_tulip'),
      )
  }
for (const [x, z] of [
  [-7, 11],
  [3, 12],
  [12, 2],
  [-12, 6],
  [9, -9],
]) {
  set(x, 0, z, stone())
  set(x, 1, z, 'stone_bricks')
  set(x, 2, z, 'cobblestone_wall')
  set(x, 3, z, lamp)
}
for (const [x, z] of [
  [-8, 7],
  [7, 7],
  [-9, 2],
  [9, -4],
  [-7, 8],
  [5, 7],
]) {
  cluster(x, 2, z, 2, 2, 2, rand() < 0.5 ? hedge : 'flowering_azalea_leaves')
}
const coords = [...blocks.keys()].map((k) => k.split(',').map(Number))
const min = [0, 1, 2].map((i) => Math.min(...coords.map((p) => p[i])))
const [w, h, d] = [0, 1, 2].map((i) => Math.max(...coords.map((p) => p[i])) - min[i] + 1)
const palette = new Map([['air', 0]]),
  data = new Int8Array(w * h * d)
for (const [x, y, z] of coords) {
  const state = get(x, y, z)
  if (!palette.has(state)) palette.set(state, palette.size)
  data[x - min[0] + w * (z - min[2] + d * (y - min[1]))] = palette.get(state)
}
if (palette.size > 128) throw Error('Demo needs multi-byte IDs')
const bytes = await write(
  {
    Schematic: {
      Version: new Int32(3),
      DataVersion: new Int32(3955),
      Width: new Int16(w),
      Height: new Int16(h),
      Length: new Int16(d),
      Offset: new Int32Array(3),
      Blocks: {
        Palette: Object.fromEntries([...palette].map(([b, i]) => ['minecraft:' + b, new Int32(i)])),
        Data: data,
        BlockEntities: [],
      },
    },
  },
  { rootName: '', compression: 'gzip' },
)
await writeFile('public/Sakura Cottage.schem', bytes)
console.log({ w, h, d, blocks: blocks.size, states: palette.size })
