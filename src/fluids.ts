import type { Schematic } from './schematic.ts'

export function fluid(state: string) {
  const match = /^(water|lava)(?:\[level=(\d+)\])?$/.exec(state)
  if (match) return { kind: match[1], level: Number(match[2] ?? 0) }
}

// A tick reads one snapshot. New cells cannot propagate until the next tick.
export function simulate<S extends Schematic>(source: S) {
  if (!source.palette.some(fluid) || source.ids.length > 262144 || source.count > 16000 ||
      source.palette.length > 4096) return
  const ids = source.ids.slice(), palette = source.palette.slice()
  const { width: w, length: d } = source, plane = w * d
  const active = new Set<number>()
  const intern = (name: string) => {
    const id = palette.indexOf(name)
    return id < 0 ? palette.push(name) - 1 : id
  }
  // Register all preview states before movement caches collision shapes.
  const states = ['water', 'lava'].map(kind =>
    Array.from({ length: 9 }, (_, level) => intern(`${kind}[level=${level}]`)))
  const stone = intern('stone'), rock = intern('cobblestone'), glass = intern('obsidian')
  const types = palette.map(fluid)
  for (let i = 0; i < ids.length; i++) if (types[ids[i]]) active.add(i)
  if (!active.size || active.size > 8192) return
  let tick = 0, idle = 0
  function step() {
    if (idle >= 6 || tick >= 1200) return false
    tick++
    const changes = new Map<number, number>()
    for (const i of active) {
      const cell = types[ids[i]]!
      const lava = cell.kind === 'lava', below = i - plane
      const x = i % w, z = Math.floor(i / w) % d
      const sides: number[] = []
      if (x) sides.push(i - 1)
      if (x + 1 < w) sides.push(i + 1)
      if (z) sides.push(i - w)
      if (z + 1 < d) sides.push(i + w)
      if (lava && [...sides, i + plane].some(n => types[ids[n]]?.kind === 'water')) {
        changes.set(i, cell.level ? rock : glass)
        continue
      }
      if (lava && tick % 6) continue
      const down = types[ids[below]]
      if (lava && down?.kind === 'water') {
        changes.set(below, stone)
        continue
      }
      const flow = states[Number(lava)]
      if (below >= 0 && !ids[below]) {
        if (!changes.has(below)) changes.set(below, flow[8])
        continue
      }
      if (down && cell.level !== 0) continue
      const level = (cell.level >= 8 ? 0 : cell.level) + (lava ? 2 : 1)
      if (level > 7) continue
      for (const n of sides) {
        const id = changes.get(n) ?? ids[n], other = types[id]
        if (!id || (other?.kind === cell.kind && other.level < 8 && other.level > level))
          changes.set(n, flow[level])
      }
    }
    let changed = false
    for (const [i, id] of changes) {
      if (!ids[i] && active.size >= 8192) continue
      ids[i] = id
      if (types[id]) active.add(i)
      else active.delete(i)
      changed = true
    }
    idle = changed ? 0 : idle + 1
    return changed
  }
  return { world: { ...source, ids, palette }, step }
}
