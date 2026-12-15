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
const kinds: [RegExp, number][] = [
  [/leaves|azalea/, 4],
  [/log|stem|_wood/, 2],
  [/plank|spruce|oak|bamboo|birch/, 3],
  [/brick|tile/, 1],
  [/grass|moss|dirt/, 5],
  [/glass/, 6],
  [/shroomlight|froglight|lantern/, 7],
  [/water/, 8],
  [/concrete|terracotta|quartz|snow/, 9],
]
export type Paint = { rgb: number[]; tile: number; group: number }
function paint(hex: string, tile = 0, group = 0): Paint {
  return { rgb: [0, 2, 4].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2), tile, group }
}
const stem = paint('629339', 5),
  iron = paint('483630', 2),
  dirt = paint('8e6444', 5)
type Vec = [number, number, number]
type Part = { lo: Vec; hi: Vec; paint: Paint }
export function block(state: string) {
  const name = state.split('[')[0]
  const dye = name.match(/^(light_blue|light_gray|[a-z]+)_/)?.[1]
  const hex =
    (name !== 'white_terracotta' && dye && dyes[dye]) ||
    colors.find(([rule]) => rule.test(name))?.[1] ||
    '999792'
  const group = /glass/.test(name)
    ? 1
    : name === 'water'
      ? 2
      : /shroomlight|lantern|torch|froglight|glowstone|lava|magma/.test(name)
        ? 3
        : 0
  const p = paint(hex, kinds.find(([r]) => r.test(name))?.[1], group)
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
  if (name.endsWith('_slab') && !state.includes('type=double')) plate(0.5)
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
  } else if (name.includes('button')) add(0.32, 0.36, 0, 0.68, 0.64, 0.14)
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
    solid: full && group !== 1 && group !== 2,
    side: name === 'grass_block' ? dirt : null,
    leaves: /leaves/.test(name),
  }
}
