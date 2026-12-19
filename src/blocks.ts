import { chest } from './chests.ts'
const dyes: Record<string, string> = {
  white: 'fffcf3',
  orange: 'f58126',
  magenta: 'c249bd',
  light_blue: '69bdea',
  yellow: 'ffda46',
  lime: '93cd36',
  pink: 'f893b4',
  gray: '535761',
  light_gray: 'aeaba6',
  cyan: '1b9ca6',
  purple: '8044ba',
  blue: '3d57ba',
  brown: '855639',
  green: '59782b',
  red: 'ca3c32',
  black: '252433',
}
const colors: [RegExp, string][] = [
  [/cherry_leaves/, 'ffabd2'],
  [/spruce_leaves/, '347454'],
  [/flowering_azalea/, '83ae40'],
  [/leaves|azalea|vine/, '63982d'],
  [/grass|moss_block|moss_carpet|fern/, '92bb49'],
  [/lily_pad|cactus/, '4f973b'],
  [/dirt_path/, 'c29d63'],
  [/dirt|farmland|mud/, '8d6043'],
  [/mossy/, '7f895d'],
  [/water$/, '329fc3'],
  [/white_terracotta/, 'fff1d4'],
  [/glass/, 'bee2ec'],
  [/shroomlight|lantern|torch|froglight|glowstone|campfire/, 'ffb948'],
  [/lava|magma/, 'ff6419'],
  [/snow|quartz|calcite|bone/, 'fffaf0'],
  [/cherry_log/, '5c3640'],
  [/dark_oak/, '573021'],
  [/spruce_log/, '7c482a'],
  [/spruce/, 'a06739'],
  [/birch/, 'e4cc9a'],
  [/oak|chest|barrel|crafting|bookshelf/, 'cf9450'],
  [/cherry/, 'ffc8c3'],
  [/jungle/, 'b97f53'],
  [/bamboo/, 'cfa840'],
  [/crimson|mangrove/, '893c39'],
  [/acacia/, 'c9663b'],
  [/warped/, '28777d'],
  [/sand|end_stone/, 'eed498'],
  [/deepslate_tile/, '495e79'],
  [/polished_deepslate/, '354456'],
  [/deepslate|basalt/, '515362'],
  [/blackstone|obsidian/, '302937'],
  [/prismarine|oxidized|weathered/, '55a799'],
  [/copper/, 'c4724b'],
  [/nether/, '753038'],
  [/stone_brick/, 'a29e97'],
  [/brick|granite/, 'b95b45'],
  [/diorite|iron/, 'd1cccb'],
  [/tuff/, '666965'],
  [/ice|diamond/, '7fdefa'],
  [/emerald/, '35ca75'],
  [/lapis/, '416ddc'],
  [/gold|hay/, 'ffc646'],
  [/redstone|poppy|rose/, 'ef3228'],
  [/amethyst|allium|purpur/, 'c378ee'],
  [/dandelion|sunflower/, 'ffdf31'],
  [/daisy/, 'ffffff'],
  [/coal/, '292c31'],
]
export type Paint = { name: string; group: number }
const stem = { name: 'plant_stalk', group: 0 }, iron = { name: 'lamp_frame', group: 0 }
const woods = /^(oak|dark_oak|pale_oak|birch|acacia|spruce|cherry|jungle|mangrove|bamboo|warped|crimson)$/

export function faceTexture(state: string, face: number) {
  const name = state.split('[')[0]
  if (/redstone_lamp|copper_bulb/.test(name)) return state.includes('lit=true') ? 'glowstone' : 'brown_terracotta'
  if (name === 'redstone_wire') return state.includes('power=0') ? 'nether_bricks' : 'red_concrete'
  if (name === 'barrel') {
    const facing = state.match(/facing=(\w+)/)?.[1] ?? 'north'
    const front = ['east','west','up','down','south','north'].indexOf(facing)
    if (face === front) return state.includes('open=true') ? 'barrel_top_open' : 'barrel_top'
    return face === (front ^ 1) ? 'barrel_bottom' : 'barrel_side'
  }
  if (name === 'crafting_table') {
    if (face === 2) return 'crafting_table_top'
    if (face === 3) return 'oak_planks'
    return face === 1 || face === 4 ? 'crafting_table_front' : 'crafting_table_side'
  }
  if (name === 'grass_block') return face === 2 ? 'grass_block_top' : face === 3 ? 'dirt' : 'grass_block_side'
  if (/_log$|_stem$|_pillar$|^hay_block$|^basalt$/.test(name)) {
    const axis = state.match(/axis=([xyz])/)?.[1] ?? 'y'
    return name + (face >> 1 === 'xyz'.indexOf(axis) ? '_top' : name === 'basalt' ? '_side' : '')
  }
  if (/^(furnace|blast_furnace|smoker|pumpkin|carved_pumpkin|jack_o_lantern)$/.test(name)) {
    const pumpkin = /pumpkin|lantern/.test(name)
    const base = pumpkin ? 'pumpkin' : name
    if (face === 2 || face === 3) return base + '_top'
    const front = state.match(/facing=(\w+)/)?.[1] ?? 'north'
    if (['east','west','up','down','south','north'][face] === front && name !== 'pumpkin')
      return pumpkin ? name : name + (state.includes('lit=true') ? '_front_on' : '_front')
    return base + '_side'
  }
  if (name.endsWith('_door')) return name + (state.includes('half=upper') ? '_top' : '_bottom')
  if (name === 'water' || name === 'lava') return name + '_still'
  if (name.endsWith('_wood')) return name.replace(/_wood$/, '_log')
  const base = name.replace(/_(stairs|slab|wall|fence|fence_gate|button|pressure_plate|pane)$/, '')
  return woods.test(base) ? base + '_planks' : /(_brick|^brick|_tile)$/.test(base) ? base + 's' : base
}

export function pigment(name: string) {
  if (name === 'plant_stalk') return '629339'
  if (name.startsWith('blast_furnace_')) return '575960'
  if (name.startsWith('smoker_')) return '74533e'
  if (name.startsWith('furnace_')) return '858585'
  if (name === 'lamp_frame') return '483630'
  if (/pumpkin|jack_o_lantern/.test(name)) return 'db8224'
  if (name.startsWith('water_')) return '329fc3'
  if (name.startsWith('pale_oak')) return 'dbd5c7'
  if (name === 'granite') return 'a87967'
  if (name === 'andesite') return '888b8c'
  if (name === 'oak_log') return '735033'
  if (name === 'birch_log') return 'e2decd'
  if (name === 'acacia_log') return '71695e'
  if (name.endsWith('_log_top')) name = name.replace('_log_top', '_planks')
  const dye = name.match(/^(light_blue|light_gray|[a-z]+)_/)?.[1]
  return (
    (name !== 'white_terracotta' && dye && dyes[dye]) ||
    colors.find(([rule]) => rule.test(name))?.[1] ||
    '999792'
  )
}
type Vec = [number, number, number]
type Part = { lo: Vec; hi: Vec; paint: Paint }
export function block(state: string) {
  const name = state.split('[')[0]
  const group = /lit=true|power=[1-9]|powered=true/.test(state) && /lamp|bulb|wire|repeater|comparator|lever|button/.test(name) ? 3 : /glass/.test(name)
    ? 1
    : name === 'water'
      ? 2
      : /shroomlight|lantern|torch|froglight|glowstone|lava|magma/.test(name)
        ? 3
        : 0
  const p = { name, group }
  const parts: Part[] = []
  const add = (x: number, y: number, z: number, X: number, Y: number, Z: number, material = p) =>
    parts.push({ lo: [x, y, z], hi: [X, Y, Z], paint: material })
  const top = /half=top|type=top/.test(state),
    f = state.match(/facing=(\w+)/)?.[1]
  const plate = (height: number) => add(0, top ? 1 - height : 0, 0, 1, top ? 1 : height, 1)
  const thin = (size: number, y: number, Y: number) =>
    add(0.5 - size, y, 0.5 - size, 0.5 + size, Y, 0.5 + size)
  const across = (a: number, b: number) =>
    f === 'west' || f === 'east' ? add(a, 0, 0, b, 1, 1) : add(0, 0, a, 1, 1, b)
  if (name === 'chest') {
    const side = chest(state)
    const paired = side.type === 'left' || side.type === 'right'
    const dx = paired ? side.dx : 0, dz = paired ? side.dz : 0
    add(dx < 0 ? 0 : 1/16, 0, dz < 0 ? 0 : 1/16,
      dx > 0 ? 1 : 15/16, 14/16, dz > 0 ? 1 : 15/16)
    const start = paired ? (dx + dz > 0 ? 15/16 : 0) : 7/16
    const end = start + (paired ? 1/16 : 2/16)
    const latch = { name: 'iron_block', group: 0 }
    if (f === 'east' || f === 'west') {
      const x = f === 'east' ? 15/16 : 0
      add(x, 7/16, start, x + 1/16, 11/16, end, latch)
    } else {
      const z = f === 'south' ? 15/16 : 0
      add(start, 7/16, z, end, 11/16, z + 1/16, latch)
    }
  } else if (name.endsWith('_slab') && !state.includes('type=double')) plate(0.5)
  else if (name.endsWith('_stairs')) {
    plate(0.5)
    add(
      f === 'east' ? 0.5 : 0,
      top ? 0 : 0.5,
      f === 'south' ? 0.5 : 0,
      f === 'west' ? 0.5 : 1,
      top ? 0.5 : 1,
      f === 'north' ? 0.5 : 1,
    )
  } else if (/carpet|lily_pad|pressure_plate|rail|redstone_wire/.test(name)) plate(0.063)
  else if (name === 'snow') plate(Number(state.match(/layers=(\d)/)?.[1] ?? 1) / 8)
  else if (name.endsWith('trapdoor') && !state.includes('open=true')) plate(0.18)
  else if (/door|ladder|vine/.test(name))
    across(f === 'east' || f === 'south' ? 0 : 0.83, f === 'east' || f === 'south' ? 0.17 : 1)
  else if (/_pane|iron_bars/.test(name)) {
    const ns = /north=true|south=true/.test(state),
      ew = /east=true|west=true/.test(state)
    if (ns) add(0.45, 0, 0, 0.55, 1, 1)
    if (ew || !ns) add(0, 0, 0.45, 1, 1, 0.55)
  } else if (/_fence|_wall$/.test(name)) {
    const a = name.endsWith('wall') ? 0.27 : 0.14
    thin(a, 0, 1)
    for (const y of [0.28, 0.7]) {
      if (!state.includes('west=false')) add(0, y, 0.42, 0.5 - a, y + 0.15, 0.58)
      if (!state.includes('east=false')) add(0.5 + a, y, 0.42, 1, y + 0.15, 0.58)
      if (state.includes('north=true')) add(0.42, y, 0, 0.58, y + 0.15, 0.5 - a)
      if (state.includes('south=true')) add(0.42, y, 0.5 + a, 0.58, y + 0.15, 1)
    }
  } else if (/^(soul_)?lantern$/.test(name)) {
    add(0.19, 0, 0.19, 0.81, 0.12, 0.81, iron)
    thin(0.25, 0.12, 0.75)
    add(0.19, 0.75, 0.19, 0.81, 0.86, 0.81, iron)
    add(0.42, 0.86, 0.42, 0.58, 1, 0.58, iron)
  } else if (name.includes('torch')) {
    add(0.44, 0, 0.44, 0.56, 0.5, 0.56, iron)
    thin(0.085, 0.5, 0.69)
  } else if (name === 'lever') {
    plate(0.12)
    thin(0.09, 0.12, state.includes('powered=true') ? 0.36 : 0.72)
  } else if (/^(repeater|comparator)$/.test(name)) {
    plate(0.125)
    thin(0.09, 0.125, 0.38)
  } else if (name.includes('button') && state.includes('face=floor')) thin(0.2, 0, 0.14)
  else if (name.includes('button') && state.includes('face=ceiling')) thin(0.2, 0.86, 1)
  else if (name.includes('button')) add(0.32, 0.36, 0, 0.68, 0.64, 0.14)
  else if (/tulip|poppy|daisy|allium|dandelion|orchid|cornflower|peony|rose_bush|sunflower/.test(name)) {
    add(0.45, 0, 0.45, 0.55, 0.7, 0.55, stem)
    add(0.2, 0.24, 0.44, 0.69, 0.38, 0.56, stem)
    thin(0.215, 0.6, 0.9)
  } else if (/^(short_grass|tall_grass|grass|fern|wheat)$/.test(name)) {
    thin(0.07, 0, 0.76)
    add(0.19, 0, 0.3, 0.32, 0.48, 0.44)
    add(0.6, 0, 0.54, 0.77, 0.55, 0.64)
  } else add(0, 0, 0, 1, 1, 1)
  const full =
    parts.length === 1 && parts[0].lo.every((v) => v === 0) && parts[0].hi.every((v) => v === 1)
  return {
    parts,
    full,
    group,
    solid: full && !name.endsWith('_leaves') && group !== 1 && group !== 2,
    axis: /_(log|wood|stem|pillar)$|^hay_block$|^basalt$/.test(name) ? state.match(/axis=([xz])/)?.[1] : undefined,
    leaves: /leaves/.test(name),
  }
}
