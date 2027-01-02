import type { Plan } from './generation.ts'

export function normalizeBits(text: string) {
  return text.replace(/[一二兩两三四五六七八九](?=位元?二[進进]制)/g, digit =>
    String('一二三四五六七八九'.indexOf(digit.replace(/[兩两]/, '二')) + 1))
}

// Exact short requests only. Custom designs still go through the provider.
export function logicDesign(text: string) {
  const request = text.trim().replace(/^(?:build|make) (?:an? )?/i, '')
  const xor = /^(?:雙控樓梯燈|XOR staircase lamp)$/i.test(request)
  const latch = /^(?:中繼器鎖存器|repeater D latch)$/i.test(request)
  const pulse = /^(?:偵測器脈衝延長器|observer pulse extender)$/i.test(request)
  const toggle = /^(?:單掣記憶燈|T flip-flop lamp)$/i.test(request)
  const bits = Number(normalizeBits(request).match(/^([234])(?:位元?二[進进]制[計计][數数]器|-bit binary counter)$/i)?.[1])
  if (!xor && !latch && !pulse && !toggle && !bits) return
  const width = bits ? 4 * bits + 2 : 8, depth = xor ? 8 : 6
  const ops: Plan['ops'] = [['fill', 'smooth_stone', 0, 0, 0, width - 1, 0, depth - 1]]
  const put = (b: string, x: number, z: number) => ops.push(['fill', b, x, 1, z, x, 1, z])
  const lever = 'lever[face=floor,facing=north,powered=false]'
  const lamp = 'redstone_lamp[lit=false]'
  const repeater = (facing: string, delay = 1) => `repeater[facing=${facing},delay=${delay},locked=false,powered=false]`
  if (xor) {
    // Diagonally opposite dust inputs give A-B and B-A. Isolate both branches before merging.
    const dust = (x: number, z: number, sides: string) => put(`redstone_wire[power=0,${sides.split(' ').map(s => s + '=side').join(',')}]`, x, z)
    put(lever, 3, 3)
    put(lever, 4, 6)
    dust(3, 4, 'north east')
    dust(4, 5, 'south west')
    put('comparator[facing=west,mode=subtract,powered=false]', 4, 4)
    put('comparator[facing=east,mode=subtract,powered=false]', 3, 5)
    put(repeater('west'), 5, 4)
    put(repeater('east'), 2, 5)
    for (const [x, end, side] of [[1, 5, 'east'], [6, 4, 'west']] as const) {
      dust(x, 1, `south ${side}`)
      for (let z = 2; z < end; z++) dust(x, z, 'north south')
      dust(x, end, `north ${side}`)
    }
    put(repeater('west'), 2, 1)
    put(lamp, 3, 1)
    put(repeater('east'), 4, 1)
    dust(5, 1, 'east west')
  } else if (latch) {
    put(lever, 2, 3)
    put(repeater('west'), 3, 3)
    put(lamp, 4, 3)
    put(lever, 3, 1)
    put(repeater('north'), 3, 2)
  } else if (pulse) {
    put(lever, 1, 3)
    put('observer[facing=west,powered=false]', 2, 3)
    put(repeater('west', 4), 3, 3)
    put('sticky_piston[facing=east,extended=false]', 4, 3)
    put('gold_block', 5, 3)
  } else {
    put('stone_button[face=floor,facing=north,powered=false]', 1, 3)
    // Carry on the falling edge. The next bulb starts powered but unlit.
    for (let n = 0; n < (bits || 1); n++) {
      const x = 2 + 4 * n
      put(`copper_bulb[lit=false,powered=${n > 0}]`, x, 3)
      put('comparator[facing=west,mode=compare,powered=false]', x + 1, 3)
      put('quartz_block', x + 2, 3)
      put(lamp, x + 2, 2)
      if (n + 1 < bits) put('redstone_wall_torch[facing=east,lit=true]', x + 3, 3)
    }
  }
  return { size: [width, 4, depth], ops, summary: request, circuitIntent: text }
}
