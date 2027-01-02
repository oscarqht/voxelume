// Two input inverters feed a shared dust line, then a third inverter and repeater.
export function delayedAnd() {
  const cell = (block, x, z) => ['fill', block, x, 1, z, x, 1, z]
  const torch = 'redstone_wall_torch[facing=east,lit=true]'
  return {
    size: [9, 4, 5],
    ops: [
      ['fill', 'stone', 0, 0, 0, 8, 0, 4],
      ...[1, 3].flatMap(z => [cell('lever[face=floor]', 0, z), cell('stone', 1, z), cell(torch, 2, z)]),
      cell('redstone_wire', 2, 2), cell('stone', 3, 2), cell(torch, 4, 2),
      cell('repeater[delay=2,facing=west]', 5, 2), cell('redstone_lamp', 6, 2),
    ],
  }
}

// Java needs powered torch supports and a final dust segment pointing at the inverter.
export function serverAnd() {
  const corrected = delayedAnd()
  for (const op of corrected.ops) {
    if (op[1].startsWith('lever')) op[1] = 'lever[face=wall,facing=west]'
    if (op[2] > 2) { op[2]++; op[5]++ }
  }
  corrected.ops.push(['fill','redstone_wire[east=side,west=side,north=none,south=none,power=0]',3,1,2,3,1,2])
  return corrected
}
