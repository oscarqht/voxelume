import { pigment } from './blocks.ts'

// Built-in solids supply pigment only. The viewer adds grain across the whole model.
export function pixels(name: string) {
  const base = parseInt(pigment(name), 16)
  const data = new Uint8ClampedArray(16 * 16 * 4)
  const natural = !/glass|water|lava|magma|shroomlight|lantern|torch|froglight|glowstone|campfire|_front_on/.test(name)
  let seed = 91
  for (const c of name) seed = Math.imul(seed, 31) + c.charCodeAt(0)
  function grain(x: number, y: number) {
    const n = Math.imul(x, 30293) ^ Math.imul(y, 12497) ^ seed
    return (Math.imul(n ^ (n >>> 13), 0x9e3779b1) >>> 29) - 4
  }
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const fleck = grain(x, y), patch = grain(x >> 1, y >> 1)
    let color = base, alpha = 255, shade = natural ? 0 : patch * 4 + fleck * 2
    if (/_(log|stem)_top$/.test(name)) shade = 18
    else if (name.includes('cobblestone')) {
      if (name.includes('mossy')) color = 0x828866
      else shade = -24
    } else if (name.endsWith('_ore')) {
      const mineral = name.replace(/^(deepslate_|nether_)/, '')
      const vein = ['0030','2101','0300','1023'][y >> 2][x >> 2]
      if (vein === '0' || (x + Number(vein)) % 4 === 0 || y % 4 === 3 || fleck === -4)
        color = name.startsWith('deepslate') ? 0x484650 : name.startsWith('nether') ? 0x783435 : 0x868583
      else {
        color = mineral === 'iron_ore' ? 0xe7ad83 : parseInt(pigment(mineral), 16)
        shade = 32 - (y % 4) * 32 + fleck * 4
      }
    } else if (name === 'grass_block_side') {
      color = 0x906141
    } else if (name.includes('leaves')) {
      if (patch < -2 && fleck < 1 || fleck === -4 && patch < 0) alpha = 0
    } else if (/^(dispenser|dropper|observer)_front/.test(name)) {
      if (x < 2 || x > 13 || y < 2 || y > 13) shade = -40
      if (name.startsWith('observer') ? (y >= 5 && y <= 7 && (x === 4 || x === 11)) :
        (x-7.5)**2 + (y-8)**2 < (name.startsWith('dropper') ? 6 : 14)) color = 0x27232a
    } else if (/^(loom|fletching_table|smithing_table|cartography_table|crafter)_/.test(name)) {
      if (x < 2 || x > 13 || y < 2 || y > 13) shade = -45
      else if (name.startsWith('loom')) shade = x % 3 ? 50 : -30
      else if (name.startsWith('cartography')) color = (x + y) % 7 ? 0xe1cc91 : 0x729884
      else if (name.startsWith('fletching')) color = Math.hypot(x-8,y-8) < 3 ? 0x983535 : 0xeddaa8
      else if (name.startsWith('smithing')) color = y < 6 ? 0x858689 : 0x582e27
      else if ((x-2)%4 === 0 || (y-2)%4 === 0) color = 0x352823
    } else if (name === 'beacon_glass') {
      const edge = Math.min(x, y, 15-x, 15-y) === 0
      color = edge ? 0x91d9ec : 0xe0ffff
      alpha = edge ? 218 : (x+y === 6 || x+y === 23) ? 112 : 28
      shade = 0
    } else if (name === 'beacon') {
      // The inset crystal samples only the middle ten pixels of the tile.
      const ring = Math.max(Math.abs(x-7.5), Math.abs(y-7.5))
      color = ring >= 4 ? 0x006b85 : ring >= 3 ? base : 0x85fcff
    } else if (name.includes('glass')) {
      alpha = name === 'glass' ? 48 : 100
      shade = 0
    } else if (name.includes('shulker_box')) {
      const seam = name.endsWith('_vertical') ? x : y
      if (x === 0 || y === 0 || x === 15 || y === 15) shade = -24
      if (/_(side|vertical)$/.test(name) && seam === 9) shade = -65
    } else if (name === 'ender_chest') {
      if (x <= 1 || x >= 14 || y === 5 || y === 14) color = 0x131226
      else if ((x + y * 7) % 23 === 0) color = 0x428985
    } else if (/door/.test(name)) {
      if (x < 2 || x > 13 || y % 8 === 0 || y % 8 === 7) shade = -38
      if (name.endsWith('_door_bottom') && x === 12 && y < 3) color = 0x433831
    } else if (name === 'chest' || name === 'trapped_chest') {
      if (x <= 1 || x >= 14 || y === 5 || y === 14) color = 0x58361e
    } else if (name.startsWith('barrel_')) {
      if (name === 'barrel_side') {
        if (y === 3 || y === 12) color = 0x454142
        else if (x % 4 === 0) shade = -36
      } else if (Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)) > 5) color = 0x674124
      else if (name === 'barrel_top_open') color = 0x231913
      else if (name === 'barrel_top' && x >= 6 && x <= 9 && y === 4) color = 0x454142
    } else if (name.startsWith('crafting_table_')) {
      if (name === 'crafting_table_top') {
        color = x % 5 === 0 || y % 5 === 0 ? 0x512d1e : 0xab6036
      } else if (x < 2 || x > 13 || y < 3 || y === 14) color = 0x643820
      else if (x % 6 === 1 && y < 11) color = 0x453930
      else if (y === 5 && x % 6 < 4) color = 0xb8b6ae
    } else if (/furnace|smoker/.test(name)) {
      if (name.includes('_front') && x > 2 && x < 13 && (y >= 3 && y <= 5 || y >= 9 && y <= 13))
        color = name.endsWith('_on') && y > 10 ? 0xff962b : 0x282526
    } else if (name === 'carved_pumpkin' || name === 'jack_o_lantern') {
      if (y >= 4 && y <= 6 && Math.abs(x - 7.5) < 5 && Math.abs(x - 7.5) > 2 || y === 10 && x > 2 && x < 13)
        color = name === 'jack_o_lantern' ? 0xffec94 : 0x512817
    } else if (name.includes('water')) shade = grain(x >> 2, y) * 5 + fleck
    const offset = (y * 16 + x) * 4
    const r = color >> 16, g = (color >> 8) & 255, b = color & 255
    if (natural) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      const tone = 0.18 * luma + 0.42 * shade
      // Mix in a little warm ivory to lift dark pigments without bleaching whites.
      data[offset] = 0.73 * r + tone + 22
      data[offset + 1] = 0.73 * g + tone + 21
      data[offset + 2] = 0.73 * b + tone + 19
    } else {
      data[offset] = r + shade
      data[offset + 1] = g + shade
      data[offset + 2] = b + shade
    }
    data[offset + 3] = alpha
  }
  return data
}
