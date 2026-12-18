import type { Plan } from './generation.ts'

// A horizontal copper-bulb memory feeds two independent repeater banks.
// Java diode facing denotes the INPUT. The longest dust run loses 14 levels.
export function cottage(rows = 6, wood = 'oak') {
  if (!Number.isInteger(rows) || rows < 4 || rows > 6)
    throw Error('Choose a 2×4 to 2×6 floor for this circuit.')
  const end = rows + 5
  const ops: Plan['ops'] = []
  const put = (b: string, x: number, y: number, z: number, X = x, Y = y, Z = z) =>
    ops.push(['fill', b, x, y, z, X, Y, Z])
  const plank = wood + '_planks'
  put('stone_bricks', 0, 0, 0, 13, 4, end + 2)
  put('air', 4, 1, 3, 9, 3, end)
  put('stone_bricks', 4, 3, 3, 9, 3, 3)
  put('sea_lantern', 5, 0, 5)
  put('sea_lantern', 8, 0, end - 1)
  put('bookshelf', 4, 1, 6, 4, 2, end - 1)
  put('crafting_table', 9, 1, 6)
  // Stairway under the sliding deck, clear of both piston travel lanes.
  for (let i = 1; i <= 3; i++) put('oak_stairs[facing=north]', 7, i, 9 - i)
  put('grass_block', 0, 5, 0, 13, 5, end + 2)
  put('air', 5, 5, 4, 8, 5, end + 2)
  put(plank, 5, 5, 4, 8, 8, end + 1)
  put('air', 6, 5, 6, 7, 8, end + 1)
  put('air', 6, 5, 4, 6, 6, 5)
  put('air', 7, 5, 5, 7, 6, 5)
  put(plank, 6, 4, 5, 7, 4, end + 2)
  put('oak_stairs[facing=north]', 7, 4, 5)
  put('bookshelf', 5, 5, 7, 5, 6, 8)
  put('crafting_table', 8, 5, 7)
  put('glass', 5, 6, 9, 8, 7, 9)
  put('air', 6, 6, 9, 7, 7, 9)
  put('sea_lantern', 7, 8, 6)
  for (let i = 0; i < 3; i++) put('spruce_planks', 4 + i, 9 + i, 3, 9 - i, 9 + i, end + 2)
  for (const x of [5, 8]) put('oak_log', x, 5, end + 1, x, 8, end + 1)
  put('air', 6, 5, end + 1, 7, 7, end + 1)
  put(plank, 6, 8, end + 1, 7, 8, end + 1)
  put('oak_stairs[facing=south]', 6, 5, end + 2, 7, 5, end + 2)
  put('waxed_copper_bulb[lit=true,powered=false]', 6, 4, 4)
  put('stone_button[face=floor,facing=north,powered=false]', 6, 5, 4)
  put('stone_button[face=ceiling,facing=north,powered=false]', 6, 3, 4)
  put('comparator[facing=south,mode=compare,powered=true]', 6, 4, 3)
  for (let x = 2; x <= 11; x++) {
    const sides = `east=${x === 11 ? 'none' : 'side'},west=${x === 2 ? 'none' : 'side'},north=none,south=${[2, 6, 11].includes(x) ? 'side' : 'none'}`
    put(`redstone_wire[${sides},power=${15 - Math.abs(x - 6)}]`, x, 4, 2)
  }
  for (const left of [true, false]) {
    const x = left ? 2 : 11,
      sign = left ? 1 : -1,
      facing = left ? 'east' : 'west'
    for (let z = 3; z <= end; z++) {
      const side = z >= 6 ? 'side' : 'none'
      put(
        `redstone_wire[east=${left ? side : 'none'},west=${left ? 'none' : side},north=side,south=${z === end ? 'none' : 'side'},power=${17 - Math.abs(x - 6) - z}]`,
        x,
        4,
        z,
      )
    }
    put(
      `repeater[facing=${left ? 'west' : 'east'},delay=2,locked=false,powered=true]`,
      x + sign,
      4,
      6,
      x + sign,
      4,
      end,
    )
    put(`sticky_piston[facing=${facing},extended=true]`, x + 2 * sign, 4, 6, x + 2 * sign, 4, end)
    put(
      `piston_head[facing=${facing},short=false,type=sticky]`,
      x + 3 * sign,
      4,
      6,
      x + 3 * sign,
      4,
      end,
    )
  }
  return {
    size: [14, 12, end + 3],
    ops,
    summary: `Switchback cottage · 2×${rows} sliding floor. Use either button to toggle. Stairs beneath the right lane lead to the cellar.`,
  }
}

export function switchboard(door: boolean, control = 'lever', delay = 2) {
  const ops: Plan['ops'] = [
    ['fill', 'stone_bricks', 0, 0, 0, 8, 0, 4],
    [
      'fill',
      control === 'stone_pressure_plate'
        ? 'stone_pressure_plate[powered=false]'
        : `${control}[face=floor,facing=east,powered=false]`,
      0,
      1,
      2,
      0,
      1,
      2,
    ],
    ['fill', 'redstone_wire[east=side,west=side,north=none,south=none,power=0]', 1, 1, 2, 2, 1, 2],
    ['fill', `repeater[facing=west,delay=${delay},locked=false,powered=false]`, 3, 1, 2, 3, 1, 2],
  ]
  if (door)
    ops.push(
      ['fill', 'stone_bricks', 4, 1, 2, 4, 1, 2],
      ['fill', 'sticky_piston[facing=east,extended=false]', 5, 1, 2, 5, 2, 2],
      ['fill', 'stone_bricks', 6, 1, 2, 6, 2, 2],
      ['fill', 'stone_bricks', 8, 1, 2, 8, 2, 2],
      ['fill', 'stone_bricks', 4, 3, 2, 8, 3, 2],
      ['fill', 'redstone_wire[power=0,east=side,west=side,north=none,south=none]', 4, 2, 2, 4, 2, 2],
    )
  else ops.push(['fill', 'redstone_lamp[lit=false]', 4, 1, 2, 4, 1, 2])
  return {
    size: [9, 4, 5],
    ops,
    summary: door ? 'Sliding doorway · power to close' : 'Delayed switch lamp',
  }
}

// Closed stone wall. A wall lever strongly powers its support behind the facade.
export function concealedEntrance() {
  const { size, ops } = switchboard(true)
  ops.push(
    ['fill', 'stone_bricks', 0, 1, 1, 6, 3, 1],
    ['fill', 'stone_bricks', 0, 1, 3, 6, 3, 3],
    ['fill', 'stone_bricks', 0, 3, 2, 6, 3, 2],
    ['fill', 'stone_bricks', 0, 1, 2, 0, 2, 2],
    ['fill', 'lever[face=wall,facing=south,powered=true]', 1, 1, 4, 1, 1, 4],
    ['fill', 'redstone_wire[east=side,west=side,north=none,south=none,power=15]', 1, 1, 2, 1, 1, 2],
    ['fill', 'redstone_wire[east=side,west=side,north=none,south=none,power=14]', 2, 1, 2, 2, 1, 2],
    ['fill', 'repeater[facing=west,delay=2,locked=false,powered=true]', 3, 1, 2, 3, 1, 2],
    ['fill', 'redstone_wire[east=side,west=side,north=side,south=side,power=15]', 4, 2, 2, 4, 2, 2],
    ['fill', 'sticky_piston[facing=east,extended=true]', 5, 1, 2, 5, 2, 2],
    ['fill', 'piston_head[facing=east,short=false,type=sticky]', 6, 1, 2, 6, 2, 2],
    ['fill', 'stone_bricks', 7, 1, 2, 7, 2, 2],
  )
  return { size, ops, summary: 'Stone passage · flip the wall lever to reveal a two-block opening.' }
}
