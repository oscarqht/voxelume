import { fixture } from './fixtures.ts'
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
  if (name === 'redstone_wire') return /power=[1-9]/.test(state) ? 'red_concrete' : 'nether_bricks'
  if (/^(dispenser|dropper|observer|crafter|loom|smithing_table|cartography_table|fletching_table)$/.test(name)) {
    const front = state.match(/(?:facing|orientation)=([a-z]+)/)?.[1] ?? 'north'
    if (front === ['east','west','up','down','south','north'][face]) return name + '_front'
    return name + (face === 2 ? '_top' : '_side')
  }
  if (name.endsWith('_sign')) return name.replace(/_(wall_)?(hanging_)?sign$/, '_planks')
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
  if (name.endsWith('_bed')) return name.replace(/_bed$/, '_wool')
  if (name.endsWith('wall_torch')) return name.replace('wall_', '')
  if (name.endsWith('shulker_box')) {
    const front = state.match(/facing=(\w+)/)?.[1] ?? 'up'
    const axis = ['east','west','up','down','south','north'].indexOf(front) >> 1
    return axis === (face >> 1) ? name : name + (axis === 1 ? '_side' : '_vertical')
  }
  if (name.endsWith('_door')) return name + (state.includes('half=upper') ? '_top' : '_bottom')
  if (name === 'water' || name === 'lava') return name + '_still'
  if (name.endsWith('_wood')) return name.replace(/_wood$/, '_log')
  const base = name.replace(/_(stairs|slab|wall|fence|fence_gate|button|pressure_plate|pane)$/, '')
  return woods.test(base) ? base + '_planks' : /(_brick|^brick|_tile)$/.test(base) ? base + 's' : base
}

export function pigment(name: string) {
  if (/anvil|smithing_table|hopper/.test(name)) return '48464b'
  if (/loom|cartography_table|fletching_table|crafter|jukebox|note_block/.test(name)) return 'ad7950'
  if (/sculk|vault/.test(name)) return '12474c'
  if (name === 'beacon') return '19dce8'
  if (name === 'ender_chest') return '174445'
  if (name.startsWith('shulker_box')) return '946794'
  if (/^soul_(torch|lantern)/.test(name)) return '60fafa'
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
export const hinged = (state: string) => /_(door|trapdoor|fence_gate)(?:\[|$)/.test(state)

export function block(state: string) {
  const name = state.split('[')[0]
  const glowing = /lamp|copper_bulb/.test(name)
    ? state.includes('lit=true')
    : /power=[1-9]|powered=true/.test(state) && /wire|repeater|comparator|lever|button|pressure_plate|observer/.test(name)
  const group = glowing ? 3 : /glass/.test(name)
    ? 1
    : name === 'water'
      ? 2
      : /beacon|shroomlight|lantern|torch|froglight|glowstone|lava|magma/.test(name)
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
  // Model in sixteenths facing north, then turn around the cell center.
  const directions = ['north', 'east', 'south', 'west']
  const turn = directions.indexOf(f ?? 'north')
  function box(x: number, y: number, z: number, X: number, Y: number, Z: number, paint = p, rotation = turn) {
    for (let n = 0; n < rotation; n++) [x,z,X,Z] = [16-Z,x,16-z,X]
    add(x/16, y/16, z/16, X/16, Y/16, Z/16, paint)
  }
  const open = state.includes('open=true')
  const wood = { name: 'oak_planks', group: 0 }
  if (fixture(name,state,box)) {
    // All parts supplied by the specialized model.
  } else if (/^(chest|trapped_chest|ender_chest)$/.test(name)) {
    const side = chest(state)
    const paired = side.type === 'left' || side.type === 'right'
    const dx = paired ? side.dx : 0, dz = paired ? side.dz : 0
    add(dx < 0 ? 0 : 1/16, 0, dz < 0 ? 0 : 1/16,
      dx > 0 ? 1 : 15/16, 14/16, dz > 0 ? 1 : 15/16)
    const start = paired ? (dx + dz > 0 ? 15/16 : 0) : 7/16
    const end = start + (paired ? 1/16 : 2/16)
    const latch = { name: name === 'ender_chest' ? 'gold_block' : name === 'trapped_chest' ? 'red_concrete' : 'iron_block', group: 0 }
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
    const y = top ? 0 : 8, x = state.includes('_right') ? 8 : 0
    if (state.includes('shape=outer')) box(x,y,0,x+8,y+8,8)
    else {
      box(0,y,0,16,y+8,8)
      if (state.includes('shape=inner')) box(x,y,8,x+8,y+8,16)
    }
  } else if (name.endsWith('_bed')) {
    const head = state.includes('part=head'), z = head ? 0 : 13
    for (const x of [0,13]) box(x,0,z,x+3,3,z+3,wood)
    box(0,3,0,16,4,16,wood)
    box(0,4,0,16,9,16)
    if (head) box(1,9,1,15,10,6,{ name: 'white_wool', group: 0 })
  } else if (name.endsWith('_pressure_plate')) box(1,0,1,15,state.includes('powered=true') ? .5 : 1,15)
  else if (name === 'redstone_wire') {
    box(5,0,5,11,.5,11)
    for (const [n, dir] of directions.entries()) {
      if (state.includes(`${dir}=none`)) continue
      box(6,0,0,10,.5,5,p,n)
      if (state.includes(`${dir}=up`)) box(6,.5,0,10,16,.5,p,n)
    }
  } else if (name === 'piston_head') {
    if (f === 'up' || f === 'down') {
      const y = f === 'up' ? 12 : 0
      box(0,y,0,16,y+4,16,wood)
      box(6,y ? 0 : 4,6,10,y ? 12 : 16,10)
    } else {
      box(0,0,0,16,16,4,wood)
      box(6,6,4,10,10,16)
    }
  } else if (/carpet|lily_pad/.test(name)) plate(0.063)
  else if (name === 'snow') plate(Number(state.match(/layers=(\d)/)?.[1] ?? 1) / 8)
  else if (name.endsWith('trapdoor') && !open) plate(3/16)
  else if (/door|vine/.test(name)) {
    if (name.endsWith('_door') && open) {
      const x = state.includes('hinge=right') ? 13 : 0
      box(x,0,0,x+3,16,16)
    } else box(0,0,13,16,16,16)
  } else if (name === 'ladder') {
    for (const x of [2,12]) box(x,0,14,x+2,16,16,wood)
    for (const y of [1,5,9,13]) box(1,y,13,15,y+2,14,wood)
  } else if (name.endsWith('_fence_gate')) {
    const y = state.includes('in_wall=true') ? 2 : 5
    for (const x of [0,14]) {
      box(x,y,7,x+2,y+11,9)
      if (open) {
        for (const h of [y+1,y+7]) box(x,h,1,x+2,h+3,7)
        box(x,y+4,1,x+2,y+7,3)
      } else {
        // Each gate leaf rotates independently around its fixed post.
        const start = x ? 8 : 2, end = x ? 8 : 6
        for (const h of [y+1,y+7]) box(start,h,7,start+6,h+3,9)
        box(end,y+4,7,end+2,y+7,9)
      }
    }
  } else if (/(_pane|iron_bars|_fence|_wall)$/.test(name)) {
    const wall = name.endsWith('_wall'), fence = name.endsWith('_fence')
    const post = wall ? (state.includes('up=false') ? 0 : 4) : fence ? 2 : 1
    if (post) thin(post/16, 0, 1)
    directions.forEach((dir, n) => {
      if (wall) {
        const height = state.includes(dir + '=tall') ? 16 : state.includes(dir + '=low') ? 14 : 0
        if (height) box(5,0,0,11,height,post ? 4 : 5,p,n)
        // Without a post each center quadrant belongs to the taller adjoining arm.
        if (!post) {
          const next = directions[(n+1)%4]
          const adjacent = state.includes(next + '=tall') ? 16 : state.includes(next + '=low') ? 14 : 0
          if (height || adjacent) box(8,0,5,11,Math.max(height,adjacent),8,p,n)
        }
      } else if (state.includes(dir + '=true')) {
        if (fence) for (const y of [6,12]) box(7,y,0,9,y+3,6,p,n)
        else box(7,0,0,9,16,7,p,n)
      }
    })
  } else if (/^(soul_)?lantern$/.test(name)) {
    const y = state.includes('hanging=true') ? 1 : 0
    box(5,y,5,11,y+1,11,iron)
    box(5,y+1,5,11,y+6,11)
    box(5,y+6,5,11,y+7,11,iron)
    box(6,y+7,6,10,y+9,10,iron)
    box(7,y+9,7,9,y ? 16 : 11,9,iron)
  } else if (name.includes('wall_torch')) {
    box(7,3,14,9,7,16,wood)
    box(7,6,12,9,10,14,wood)
    box(6.5,10,11,9.5,13,14)
  } else if (name.includes('torch')) {
    box(7,0,7,9,8,9,wood)
    box(6.5,8,6.5,9.5,11,9.5)
  } else if (name === 'lever') {
    const on = state.includes('powered=true')
    if (state.includes('face=wall')) {
      box(4,2,12,12,14,16)
      box(6,on ? 3 : 9,4,10,on ? 7 : 13,12,wood)
    } else {
      const y = state.includes('face=ceiling') ? 13 : 0
      box(3,y,2,13,y+3,14)
      box(6,y ? 5 : 3,on ? 3 : 9,10,y ? 13 : 11,on ? 7 : 13,wood)
    }
  } else if (/^(repeater|comparator)$/.test(name)) {
    plate(0.125)
    thin(0.09, 0.125, 0.38)
  } else if (name.includes('button') && state.includes('face=floor')) thin(0.2, 0, state.includes('powered=true') ? .06 : .14)
  else if (name.includes('button') && state.includes('face=ceiling')) thin(0.2, state.includes('powered=true') ? .94 : .86, 1)
  else if (name.includes('button')) box(5,6,state.includes('powered=true') ? 15 : 14,11,10,16)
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
