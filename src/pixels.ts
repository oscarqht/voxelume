import { pigment } from './blocks.ts'

// Integer coordinates keep seams and grain on the same grid for every shape.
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
    const edge = Math.min(x, y, 15 - x, 15 - y)
    let color = base, alpha = 255, shade = patch * 4 + fleck * 2
    if (name.endsWith('_planks')) {
      const row = y >> 2, joint = (x + row * 5) % 16
      shade = grain(x >> 2, y) * 3 + fleck + grain(row, 7) * 2
      if (y % 4 === 3 || !joint) shade -= 36
      else if (y % 4 === 0 || joint === 1) shade += 16
    } else if (/_(log|stem)_top$/.test(name)) {
      const ring = Math.round(Math.hypot((x - 7) * 0.93, y - 8))
      shade = edge === 0 ? -70 : (ring % 3 === 0 ? -33 : 6) + fleck * 2
    } else if (/_(log|stem)$/.test(name)) {
      shade = grain(x, y >> 3) * 7 + grain(x, y >> 2) * 3 + fleck
      if (name === 'birch_log' && grain(x >> 2, y) === -4) color = 0x493e39
    } else if (/bricks|tiles/.test(name)) {
      const h = /stone_brick|deepslate/.test(name) ? 8 : 4
      const row = Math.floor(y / h), u = (x + row * 4) % 8
      if (!u || !((y + 1) % h)) shade = name === 'bricks' ? 46 : -52
      else shade = grain((x + row * 4) >> 3, row) * 5 + fleck * 2 + (y % h === 0 ? 17 : 0)
    } else if (name.includes('cobblestone')) {
      const u = (x + (y >> 2) * 2) % 4, v = y % 4
      shade = !v || (!u && v !== 2) ? -54 : v === 1 ? 21 : patch * 5
      if (name.includes('mossy') && patch < -1) color = 0x668044
    } else if (name.endsWith('_ore')) {
      const mineral = name.replace(/^(deepslate_|nether_)/, '')
      const vein = ['0030','2101','0300','1023'][y >> 2][x >> 2]
      if (vein === '0' || (x + Number(vein)) % 4 === 0 || y % 4 === 3 || fleck === -4)
        color = name.startsWith('deepslate') ? 0x484650 : name.startsWith('nether') ? 0x783435 : 0x868583
      else {
        color = mineral === 'iron_ore' ? 0xe7ad83 : parseInt(pigment(mineral), 16)
        shade = 32 - (y % 4) * 32 + fleck * 4
      }
    } else if (name === 'grass_block_side' || name === 'dirt') {
      const depth = name === 'dirt' ? -2 : 4 + (grain(x, 1) >> 1)
      if (y >= depth) color = fleck === 3 && patch === 2 ? 0xaaa097 : 0x906141
      shade = y === depth ? -31 : fleck * 6 + patch * 3
    } else if (name.includes('leaves')) {
      if (patch < -2 && fleck < 1 || fleck === -4 && patch < 0) alpha = 0
      shade = patch * 9 + fleck * 5 + (y % 2 ? -9 : 8)
    } else if (name.includes('glass')) {
      const glint = (x + y === 9 || x + y === 21) && x % 8 < 5
      alpha = edge === 0 ? 220 : glint ? 154 : name === 'glass' ? 31 : 92
      shade = glint ? 65 : edge === 0 ? 14 : 0
    } else if (/furnace|smoker/.test(name)) {
      shade = !edge ? -42 : fleck * 3
      if (name.includes('_front') && x > 2 && x < 13 && (y >= 3 && y <= 5 || y >= 9 && y <= 13))
        color = name.endsWith('_on') && y > 10 ? 0xff962b : 0x282526
    } else if (name === 'carved_pumpkin' || name === 'jack_o_lantern') {
      if (y >= 4 && y <= 6 && Math.abs(x - 7.5) < 5 && Math.abs(x - 7.5) > 2 || y === 10 && x > 2 && x < 13)
        color = name === 'jack_o_lantern' ? 0xffec94 : 0x512817
    } else if (/water|deepslate/.test(name)) shade = grain(x >> 2, y) * 5 + fleck
    else if (/diorite|granite|andesite|gravel|grass/.test(name)) shade = fleck * 7 + patch * 4
    else if (/concrete|snow|terracotta|quartz/.test(name)) shade = fleck * 2
    const offset = (y * 16 + x) * 4
    // Keep the pixel grid crisp, but let scene lighting carry most of the contrast.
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
