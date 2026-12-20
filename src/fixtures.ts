import type { Paint } from './blocks.ts'

type Box = (x:number,y:number,z:number,X:number,Y:number,Z:number,paint?:Paint,rotation?:number) => void
const material = (name:string, group = 0) => ({name,group})
const wood = material('spruce_planks'), iron = material('iron_block'), dark = material('lamp_frame')
const gold = material('gold_block'), paper = material('white_wool'), leaf = material('plant_stalk')
const dirs = ['north','east','south','west']

function track(name:string, shape:string, box:Box) {
  const rail = name === 'powered_rail' ? gold : iron
  const slope = shape.startsWith('ascending_')
  const turn = slope ? dirs.indexOf(shape.slice(10)) : shape === 'east_west' ? 1 : 0
  if (!slope && shape !== 'north_south' && shape !== 'east_west') {
    const n = ['north_east','south_east','south_west','north_west'].indexOf(shape)
    box(1,0,1,15,1,3,wood,n)
    box(13,0,3,15,1,15,wood,n)
    for (const x of [3,11]) {
      box(x,1,0,x+2,2,13-x,rail,n)
      box(x,1,13-x,16,2,15-x,rail,n)
    }
    return
  }
  const step = slope ? 2 : 16
  for (let z = 0; z < 16; z += step) {
    const y = slope ? 14-z : 0
    for (const x of [3,11]) box(x,y+1,z,x+2,y+2,z+step,rail,turn)
    if (name !== 'rail') box(7,y+1,z,9,y+2,z+step,material('red_concrete'),turn)
  }
  for (let z = 0; z < 16; z += 4) {
    const y = slope ? 14-z : 0
    box(1,y,z,15,y+1,z+2,wood,turn)
  }
}

// Axis-aligned miniatures share the renderer, collision and visual export path.
export function fixture(name:string, state:string, box:Box) {
  const num = (key:string, fallback = 0) => Number(state.match(new RegExp(`\\b${key}=(\\d+)`))?.[1] ?? fallback)
  const rim = (a:number,b:number,y:number,Y:number,m?:Paint) => {
    box(a,y,a,16-a,Y,b,m); box(a,y,16-b,16-a,Y,16-a,m)
    box(a,y,b,b,Y,16-b,m); box(16-b,y,b,16-a,Y,16-b,m)
  }
  if (name === 'beacon') {
    // Inset the foot slightly so it never shares a face with the glass.
    box(0,0,0,16,16,16,material('beacon_glass',1))
    box(2,.25,2,14,3,14,material('obsidian'))
    box(3,3,3,13,13,13,material('beacon',3))
  } else if (name.endsWith('_sign') || name.endsWith('_banner')) {
    const wall = name.includes('_wall_'), hanging = name.endsWith('_hanging_sign'), banner = name.endsWith('_banner')
    const turn = wall ? undefined : (Math.round(num('rotation')/4)+2)%4
    const z = wall ? 14 : 7
    if (hanging) for (const x of [3,12]) box(x,11,z,x+1,16,z+1,dark,turn)
    else if (!wall) box(7,0,7,9,banner ? 15 : 6,9,wood,turn)
    if (banner) box(2,1,z-1,14,16,z,undefined,turn)
    else box(0,hanging ? 2 : 6,z,16,hanging ? 11 : 15,z+2,undefined,turn)
  } else if (name.endsWith('anvil')) {
    box(2,0,2,14,4,14); box(4,4,3,12,5,13); box(6,5,4,10,10,12); box(3,10,0,13,16,16)
  } else if (name === 'grindstone') {
    const ceiling = state.includes('face=ceiling'), wall = state.includes('face=wall')
    for (const x of [2,12]) box(x,ceiling ? 7 : wall ? 6 : 0,6,x+2,ceiling ? 16 : 10,wall ? 16 : 10,wood)
    box(4,3,2,12,14,14); box(1,7,7,2,9,9,dark); box(14,7,7,15,9,9,dark)
  } else if (name === 'stonecutter') {
    box(0,0,0,16,9,16); box(1,9,7,15,13,9,iron); box(4,13,7,12,15,9,iron)
  } else if (name === 'brewing_stand') {
    box(1,0,1,15,2,15,dark); box(7,2,7,9,15,9,gold)
    box(2,10,7,7,12,9,dark); box(9,10,7,14,12,9,dark)
    for (const [n,x,z] of [[0,2,5],[1,10,5],[2,6,11]]) if (state.includes(`has_bottle_${n}=true`)) {
      box(x,2,z,x+4,7,z+4,material('purple_wool')); box(x+1,7,z+1,x+3,9,z+3,iron)
    }
  } else if (name === 'enchanting_table' || name === 'lectern') {
    if (name === 'lectern') {
      box(0,0,0,16,2,16,wood); box(4,2,4,12,11,12,wood); box(0,11,1,16,13,15,wood)
      if (!state.includes('has_book=true')) return true
    } else {
      box(0,0,0,16,10,16,material('obsidian'))
      const cloth = material('red_wool')
      box(3,10,0,13,12,16,cloth)
      for (const x of [0,13]) box(x,10,3,x+3,12,13,cloth)
      for (const x of [0,13]) for (const z of [0,13]) box(x,10,z,x+3,12,z+3,material('diamond_block'))
    }
    for (const x of [2,8]) box(x,13,4,x+5.8,15,12,paper)
  } else if (name.endsWith('campfire')) {
    for (const x of [1,11]) { box(x,0,0,x+4,4,16,wood); box(0,4,x,16,7,x+4,wood) }
    if (!state.includes('lit=false')) {
      const flame = material(name.startsWith('soul') ? 'soul_torch' : 'torch',3)
      box(4,4,5,12,11,11,flame); box(7,11,6,10,15,9,flame)
    }
  } else if (name.endsWith('cauldron') || name === 'composter' || name === 'hopper') {
    const hopper = name === 'hopper', bin = name === 'composter'
    const m = bin ? wood : dark
    rim(0,2,hopper ? 10 : 4,16,m); box(0,hopper ? 9 : 0,0,16,hopper ? 10 : 4,16,m)
    if (hopper) {
      box(4,4,4,12,9,12,dark)
      if (/facing=(north|south|east|west)/.test(state)) box(6,4,0,10,8,4,dark)
      else box(6,0,6,10,4,10,dark)
    } else {
      const level = num('level',name === 'lava_cauldron' ? 3 : 0)
      if (level) box(2,4,2,14,4+Math.min(11,level*(bin ? 1.5 : 3.5)),14,
        bin ? material('dirt') : name.startsWith('lava') ? material('lava_still',3) : material(name.startsWith('water') ? 'water_still' : 'snow_block'))
    }
  } else if (name.endsWith('rail')) track(name,state.match(/shape=(\w+)/)?.[1] ?? 'north_south',box)
  else if (/^(farmland|dirt_path)$/.test(name)) box(0,0,0,16,15,16)
  else if (/^(wheat|beetroots|potatoes|carrots|nether_wart|sweet_berry_bush|torchflower_crop|melon_stem|pumpkin_stem)$/.test(name)) {
    const age = num('age'), max = /beetroots|nether_wart|berry/.test(name) ? 3 : 7
    const h = 3+Math.round(11*age/max)
    for (const x of [2,7,12]) for (const z of [3,10]) {
      box(x,0,z,x+2,age === max ? h-3 : h,z+2,leaf)
      if (age === max) box(x-1,h-3,z-1,x+3,h,z+3,material(name === 'wheat' ? 'hay_block' : name === 'carrots' ? 'orange_wool' : 'red_wool'))
    }
  } else if (name === 'flower_pot' || name.startsWith('potted_')) {
    box(5,0,5,11,6,11,material('bricks'))
    if (name !== 'flower_pot') { box(7,6,7,9,12,9,leaf); box(5,11,5,11,15,11,material(name.slice(7))) }
  } else if (/^(sugar_cane|bamboo|cactus|kelp|kelp_plant|chain|end_rod|lightning_rod)$/.test(name)) {
    const r = name === 'cactus' ? 7 : name === 'sugar_cane' ? 4 : 1.5
    box(8-r,0,8-r,8+r,16,8+r,/cane|kelp|cactus/.test(name) ? leaf : undefined)
  } else if (/_sapling$|mushroom$|^azalea$|^dead_bush$|^seagrass$|^large_fern$|^lily_of_the_valley$|^torchflower$/.test(name)) {
    box(7,0,7,9,10,9,wood); box(3,6,3,13,12,13,name.includes('mushroom') ? undefined : leaf)
  } else if (name === 'bell') {
    for (const x of [0,14]) box(x,0,6,x+2,16,10,wood)
    box(2,14,7,14,16,9,wood); box(5,6,5,11,14,11,gold); box(4,4,4,12,6,12,gold)
  } else if (name === 'scaffolding') {
    for (const x of [0,14]) for (const z of [0,14]) box(x,0,z,x+2,14,z+2,wood)
    box(0,14,0,16,16,16,wood)
  } else if (name === 'conduit') box(5,5,5,11,11,11,material('prismarine'))
  else if (name === 'spawner' || name === 'trial_spawner') {
    for (const y of [0,7,14]) rim(0,2,y,y+2,dark)
    for (const x of [0,7,14]) for (const z of [0,7,14]) {
      if (x !== 7 || z !== 7) for (const y of [2,9]) box(x,y,z,x+2,y+5,z+2,dark)
    }
    box(5,5,5,11,11,11,material(name === 'spawner' ? 'torch' : 'soul_torch',3))
  } else return false
  return true
}
