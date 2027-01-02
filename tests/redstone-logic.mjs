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
