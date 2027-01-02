// Collect a complete displacement before writing any cell. Adhering surfaces
// pull their neighbours, ordinary blocks only transmit a push along the stroke.
export function pistonLoad(first: number, step: number, piston: number, head: number,
  name: (i: number) => string, near: (i: number) => number[], movable: (i: number) => boolean,
  xyz: (i: number) => string, fail: (message: string) => never) {
  const load = new Set<number>()
  const adhesive = (b: string) => b === 'slime_block' || b === 'honey_block'
  function visit(i: number) {
    if (load.has(i) || i === head && i !== first || name(i) === 'air') return
    if (i === piston || !movable(i)) fail(`is blocked by ${name(i)} at ${xyz(i)}. Reroute the lane or move the obstruction.`)
    if (load.size === 12) fail(`reaches a 13th block (${name(i)} at ${xyz(i)}). Split the load across independent pistons; the push limit is 12.`)
    load.add(i)
    const adjacent = near(i)
    if (!adjacent.includes(i+step)) fail(`is blocked at the build edge after ${name(i)} at ${xyz(i)}. Leave an empty destination inside the build.`)
    visit(i+step)
    if (!adhesive(name(i))) return
    for (const j of adjacent) {
      if (j === head || j === piston || j === i+step) continue
      const b = name(j)
      if (/glazed_terracotta|^(?:repeater|comparator|redstone_wire)$/.test(b) || adhesive(b) && b !== name(i)) continue
      visit(j)
    }
  }
  visit(first)
  return [...load]
}
