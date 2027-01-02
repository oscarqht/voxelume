import type { Plan } from './generation.ts'

export const liftRequest =
  /\belevators?\b|\b(?:passenger |redstone |platform |a |the |floor |level |storey |story |multi-level )lifts?\b|^lift(?:$|\s+(?:for|with|to|between)\b)|\blift with\b|升降[機机台]|[電电]梯/i
export function floors(text: string) {
  if (!liftRequest.test(text)) return 0
  const counts = [
    ...text.matchAll(
      /(\d+|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)|[一二兩两三四五六七八九十百]+)\s*[- ]?\s*(?:floors?|levels?|storeys?|stories|story|層|层|樓|楼)/gi,
    ),
  ]
  const number = (counts.filter((match) => !/[樓楼]/.test(match[0])).at(-1) ??
    counts[0])?.[1].toLowerCase()
  if (!number) return 3
  if (Number.isFinite(+number)) return +number || -1
  if (/^[一二兩两三四五六七八九十百]{2,}$/.test(number)) return -1
  if (number === '兩' || number === '两') return 2
  return number.length === 1
    ? '〇一二三四五六七八九十'.indexOf(number)
    : 'zero one two three four five six seven eight nine ten'.split(' ').indexOf(number)
}

// A pair of one-way stepped dust runs. A call injects AFTER each station's
// take-off diode: only landings below it receive Up, only those above get Down.
export function liftDesign(count = 3, frame = 'quartz_block') {
  if (!Number.isInteger(count) || count < 2 || count > 6) throw Error('Choose 2–6 elevator floors.')
  const ops: Plan['ops'] = []
  const put = (b: string, x: number, y: number, z: number, X = x, Y = y, Z = z) =>
    ops.push(['fill', b, x + 9, y, z, X + 9, Y, Z])
  const dust = 'redstone_wire[power=0]'
  const diode = (facing: string, delay = 1) =>
    `repeater[facing=${facing},delay=${delay},powered=false,locked=false]`
  const line = (x: number, y: number, z: number, b = dust) => {
    put('gray_glazed_terracotta', x, y - 1, z)
    put(b, x, y, z)
  }
  const middleBrake = count === 3
  const roof = count * 4 + 3
  put('polished_deepslate', -9, 0, 0, 10, 0, 16)
  for (const x of [-1, 1]) put(x === 1 ? 'cyan_glazed_terracotta' : 'glass', x, 1, 10, x, roof, 10)
  for (const x of [-4, 4]) put(frame, x, 1, 11, x, roof, 11)
  for (let n = 0; n < count; n++) {
    const f = 4 + n * 4
    put(frame, -4, f - 1, 11, 4, f - 1, 16)
    put('sea_lantern', 0, f - 1, 15)
    put('iron_door[facing=south,hinge=left,open=false,powered=false]', 0, f, 11)
    put(frame, -3, f, 11, -1, f + 2, 11)
    put(frame, 1, f + 1, 11, 3, f + 2, 11)
    put('sea_lantern', 0, f + 2, 11)
    // Dock contact -> debounce -> subtract the departure interlock -> gate.
    line(2, f, 10, diode('north', 4))
    put('iron_block', 2, f, 11)
    line(1, f, 11, 'comparator[facing=east,mode=subtract,powered=false]')
    line(1, f, 12, diode('south'))
    for (let x = -5; x <= 6; x++) line(x, f, 13)
    put('stone_button[face=wall,facing=south,powered=false]', -3, f + 1, 12)
    const drop = middleBrake && n === 0 ? 9 : 7
    const isolator = middleBrake && n < 2 ? 7 + 2 * n : 8
    for (let z = 10; z >= 1; z--)
      line(-3, f + (z >= drop ? 1 : z >= 4 ? 0 : -1), z, z === isolator ? diode('south') : dust)
    for (let x = -2; x <= 4; x++) line(x, f - 1, 1, x === 0 ? diode('west') : dust)
    for (const side of [-1, 1]) {
      const x = (u: number) => (side < 0 ? -u : 1 + u)
      const y = f - (side < 0 ? 2 : 1)
      const out = side < 0 ? 'east' : 'west',
        inward = side < 0 ? 'west' : 'east'
      if (n + side >= 0 && n + side < count) {
        for (let z = 1; z <= 3; z++) line(x(4), y, z)
        line(x(5), y, 3, diode(out))
        line(x(6), y, 3)
        line(x(6), y, 4, diode('south'))
      }
      for (let u = 2; u <= 6; u++) line(x(u), y, 5)
      const delay = middleBrake && n === 1 ? 4 : side > 0 ? 2 : 1
      line(x(1), y, 5, diode(inward, delay))
      put('iron_block', x(0), y, 5)
      // A powered repeater above the falling piston would quasi-power it through slime.
      line(x(0), y, 6, side < 0 ? diode('north') : dust)
      if (n - side >= 0 && n - side < count) {
        line(x(7), y, 5, diode(inward))
        line(x(8), y, 5)
      }
      line(x(5), y, 6, diode('north'))
      for (let z = 7; z <= 12; z++) {
        const underpass = middleBrake && n === 1 && side < 0 && z >= 10
        line(x(5), underpass ? f - 1 : Math.min(f, y + z - 7), z)
      }
      if (n + side >= 0 && n + side < count) {
        line(x(6), y + side, 2)
        line(x(7), y + 2 * side, 2)
        line(x(8), y + 3 * side, 2)
        line(x(8), y + 4 * side, 3)
        line(x(8), y + 4 * side, 4)
      }
    }
  }
  // Each observer must be carried by its own half, never the opposite adhesive.
  put('gray_glazed_terracotta', -1, 0, 7, 1, 0, 8)
  put('obsidian', 1, 0, 7)
  put('obsidian', 0, count * 4 + 1, 9)
  put('honey_block', 0, 1, 7, 1, 1, 7)
  put('honey_block', 1, 1, 8, 1, 2, 8)
  put('sticky_piston[facing=up,extended=false]', 0, 2, 8)
  put('observer[facing=north,powered=false]', 0, 2, 7)
  put('sticky_piston[facing=down,extended=false]', 1, 3, 8)
  put('observer[facing=north,powered=false]', 1, 3, 7)
  put('slime_block', 0, 3, 8, 0, 3, 9)
  put('slime_block', 1, 3, 9)
  put('slime_block', 1, 4, 7, 1, 4, 9)
  put('slime_block', 0, 4, 9)
  put('iron_block', 0, 3, 10)
  put('redstone_block', 2, 4, 9)
  if (middleBrake) {
    // Stops engage the two iron tabs, not the adhesive. Both approaches take four
    // machine strokes; the middle call alone drives the 25-redstone-tick delay.
    put('iron_block', -1, 4, 9)
    put('iron_block', -1, 1, 7)
    put('piston[facing=east,extended=false]', -2, 9, 9)
    put('piston[facing=east,extended=false]', -2, 4, 7)
    for (let x = -4; x >= -8; x--) line(x, 9, 11, diode('east', 4))
    line(-9, 9, 11)
    line(-9, 9, 10, diode('south', 3))
    line(-9, 9, 9)
    for (let x = -8; x <= -4; x++) line(x, 10, 9, x === -7 ? diode('west', 2) : dust)
    line(-4, 11, 10)
    line(-3, 11, 10)
    line(-2, 10, 10)
    line(-9, 8, 8)
    line(-9, 7, 7)
    line(-8, 6, 7)
    for (let z = 7; z <= 11; z++) line(-7, 12 - z, z)
    line(-6, 1, 11, diode('west'))
    line(-5, 1, 11)
    for (let z = 9; z <= 11; z++) line(-4, 1, z)
    line(-3, 2, 9)
    line(-2, 3, 9)
    line(-2, 3, 8, diode('south'))
    put('iron_block', -2, 3, 7)
    // An express trip crosses the dock after the original button pulse ends.
    // Feed a second pulse to the subtractor without feeding back into the bus.
    for (const sign of [-1, 1]) {
      const facing = sign > 0 ? 'east' : 'west'
      line(1 + sign * 3, 8, 13, diode(facing))
      line(1 + sign * 5, 8, 14, diode('north', 4))
      line(1 + sign * 5, 8, 15)
      for (let k = 4; k > 0; k--) line(1 + sign * k, 8, 15, diode(facing, 4))
    }
    line(1, 8, 15)
    line(1, 8, 14, diode('south', 4))
  }
  connectDust(ops)
  return {
    size: [20, roof + 1, 17],
    ops,
    summary: `${count}-stop piston lift · Call a landing, walk in and select a floor.`,
  }
}

// Export the same connections that Java would settle on after the first pulse.
// Keep isolated observer contacts as dots, and extend a single arm into a line.
function connectDust(ops: Plan['ops']) {
  const cells = new Map<string, string>()
  for (const [, block, x, y, z, X, Y, Z] of ops)
    for (let i = x; i <= X; i++)
      for (let j = y; j <= Y; j++)
        for (let k = z; k <= Z; k++) cells.set(`${i},${j},${k}`, block)
  const directions = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }
  for (const op of ops) {
    const [, block, x, y, z] = op
    if (!block.startsWith('redstone_wire')) continue
    const at = (dx: number, dy: number, dz: number) => cells.get(`${x+dx},${y+dy},${z+dz}`)
    const arms = new Map<string, string>()
    for (const [side, [dx, dz]] of Object.entries(directions)) {
      const neighbor = at(dx, 0, dz)
      const aligned = dx ? /east|west/ : /north|south/
      if (neighbor === block || (neighbor?.startsWith('repeater') && aligned.test(neighbor))) arms.set(side, 'side')
      else if (!at(0, 1, 0) && at(dx, 1, dz) === block) arms.set(side, 'up')
      else if (!neighbor && at(dx, -1, dz) === block) arms.set(side, 'side')
    }
    if (arms.size === 1) {
      for (const [a, b] of [['north', 'south'], ['east', 'west']]) {
        if (arms.has(a)) arms.set(b, 'side')
        else if (arms.has(b)) arms.set(a, 'side')
      }
    }
    const sides = Object.keys(directions).map(side => `${side}=${arms.get(side) ?? 'none'}`)
    op[1] = `redstone_wire[power=0,${sides.join(',')}]`
  }
}
