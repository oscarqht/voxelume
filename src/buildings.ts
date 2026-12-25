import { neighbor } from './chests.ts'
import { block } from './blocks.ts'

// Sponge v3 palette indices are unsigned VarInts, not one byte per cell.
export function encodeBlocks(ids: Uint16Array, count: number) {
  if (count <= 128) return Int8Array.from(ids)
  const bytes = new Int8Array(ids.length * 3)
  let n = 0
  for (let id of ids) {
    while (id >= 128) {
      bytes[n++] = (id & 127) | 128
      id >>>= 7
    }
    bytes[n++] = id
  }
  return bytes.subarray(0, n)
}

const dirs = ['north', 'east', 'south', 'west']
const dx = [0, 1, 0, -1], dz = [-1, 0, 1, 0]
type Fields = Record<string, string>
function describe(state: string) {
  const [name, raw] = state.split('[')
  const p: Fields = Object.fromEntries(raw?.slice(0,-1).split(',').map(s => s.split('=')) ?? [])
  const f = dirs.indexOf(p.facing ?? 'north')
  const full = !/^(air|water|lava)$/.test(name) && block(state).full
  return { name, p, f, full, stair: name.endsWith('_stairs'), wall: name.endsWith('_wall'),
    pane: /(_pane|iron_bars)$/.test(name), fence: name.endsWith('_fence'), gate: name.endsWith('_fence_gate') }
}
type Cell = ReturnType<typeof describe>

function supportsLantern(above: Cell) {
  return above.full || above.fence || above.wall ||
    (above.name === 'chain' && (above.p.axis ?? 'y') === 'y') ||
    (above.name.endsWith('_trapdoor') && above.p.open !== 'true' && above.p.half !== 'top') ||
    ((above.stair || above.name.endsWith('_slab')) && above.p.type !== 'top' && above.p.half !== 'top')
}

export function lanternSupports(palette: string[]) {
  return palette.map(state => supportsLantern(describe(state)))
}

function corner(a: Cell, at: (direction: number) => Cell) {
  const sameHalf = (b: Cell) => b.stair && (b.p.half ?? 'bottom') === (a.p.half ?? 'bottom')
  for (const offset of [0, 2]) {
    const b = at(a.f + offset)
    if (!sameHalf(b) || b.f % 2 === a.f % 2) continue
    const guard = at(b.f + 2 - offset)
    if (sameHalf(guard) && guard.f === a.f) continue
    return (offset ? 'inner_' : 'outer_') + ((b.f + 1) % 4 === a.f ? 'left' : 'right')
  }
}

function connects(a: Cell, b: Cell, dir: number) {
  if (b.stair) return b.f === (dir + 2) % 4 && !b.p.shape?.startsWith('outer')
  if (b.full && !b.name.endsWith('_leaves')) return true
  if (a.pane) return b.pane || b.wall
  if (b.gate) return b.f % 2 !== dir % 2
  if (a.wall) return b.wall || b.pane
  return b.fence && (a.name === 'nether_brick_fence') === (b.name === 'nether_brick_fence')
}

export class SupportError extends Error {
  // Only empty cells identified by the final placement pass are eligible.
  targets: [number, number, number][] = []
  fixtures = new Map<number, 'chain' | 'stone'>()
}

// Derive only after overlays, leaving the editable plan free of stale connections.
export function resolvePlacement(ids: Uint16Array, palette: Map<string, number>, w: number, d: number, draft: boolean,
  protectedCells?: ReadonlyMap<number, unknown>, pairDoors = false) {
  const cells = [...palette.keys()].map(describe)
  const layer = w * d
  const position = (i: number): [number, number, number] => [i % w, Math.floor(i / layer), Math.floor((i % layer) / w)]
  let fixtures: SupportError | undefined
  let pairedDoors = false
  function support(message: string, i: number, ...targets: number[]) {
    const error = new SupportError(`${message} At (${position(i).join(', ')}).`)
    error.targets = targets.filter(j => ids[j] === 0).map(position)
    return error
  }
  const get = (i: number) => cells[ids[i]] ?? cells[0]
  const side = (i: number, dir: number) => neighbor(i, w, d, dx[dir % 4], dz[dir % 4])
  function put(i: number, a: Cell, fields: Fields) {
    const props = Object.entries({ ...a.p, ...fields }).map(([k,v]) => `${k}=${v}`).sort()
    const key = `${a.name}[${props.join(',')}]`
    if (!palette.has(key)) {
      if (palette.size >= 65535) throw Error('Too many connected block states.')
      palette.set(key, palette.size)
      cells.push(describe(key))
    }
    ids[i] = palette.get(key)!
  }
  const done = new Uint8Array(cells.some(a => /_(door|bed)$/.test(a.name)) ? ids.length : 0)
  for (let i = 0; i < done.length; i++) {
    const a = get(i), bed = a.name.endsWith('_bed')
    if (done[i] || (!bed && !a.name.endsWith('_door')) || protectedCells?.has(i)) continue
    const key = bed ? 'part' : 'half', first = bed ? 'foot' : 'lower', second = bed ? 'head' : 'upper'
    const reverse = a.p[key] === second
    const j = bed ? side(i, a.f + (reverse ? 2 : 0)) : i + (reverse ? -layer : layer)
    const b = get(j)
    const mismatch = b.name !== a.name || (b.p[key] && b.p[key] !== (reverse ? first : second)) ||
      Object.keys(b.p).some(k => k !== key && a.p[k] && a.p[k] !== b.p[k])
    if (j < 0 || j >= ids.length || done[j] || protectedCells?.has(j) || (ids[j] && mismatch) || (reverse && !ids[j])) {
      if (draft) continue
      throw Error(`${a.name} needs two clear cells or matching ${first} and ${second} halves.`)
    }
    const fields = { facing: 'north', ...b.p, ...a.p }
    put(i, a, { ...fields, [key]: reverse ? second : first })
    put(j, a, { ...fields, [key]: reverse ? first : second })
    done[i] = done[j] = 1
  }
  if (cells.some(a => a.stair)) for (let i = 0; i < ids.length; i++) {
    const a = get(i)
    if (a.stair && !a.p.shape) {
      const shape = corner(a, dir => get(side(i, dir)))
      if (shape) put(i, a, { shape })
    }
  }
  // Top down so a lower wall sees the resolved arms of the one above.
  for (let i = ids.length - 1; i >= 0; i--) {
    if (!ids[i]) continue
    const a = get(i), p = a.p
    const at = (dir: number) => get(side(i, dir))
    if (pairDoors && done[i] && a.name.endsWith('_door') && p.half === 'lower') {
      // Clockwise from facing points from the left leaf to the right leaf.
      const matchingDoor = (j: number) => {
        const b = get(j)
        return b.name === a.name && b.f === a.f && b.p.half !== 'upper'
      }
      const right = side(i, a.f + 1)
      if (!done[right] || !matchingDoor(right) || matchingDoor(side(i, a.f + 3)) ||
          matchingDoor(side(right, a.f + 1))) continue
      const assign = (lower: number, hinge: string) => {
        const leaf = get(lower)
        if (leaf.p.hinge === hinge) return
        put(lower, leaf, { hinge })
        put(lower + layer, get(lower + layer), { hinge })
        pairedDoors = true
      }
      assign(i, 'left')
      assign(right, 'right')
    } else if (a.name.endsWith('rail')) {
      const below = get(i-layer)
      if (!draft && i >= layer && !below.full && below.p.type !== 'top' && below.p.half !== 'top')
        throw support('Rail needs a solid top surface.', i, i-layer)
      if (p.shape) continue
      const track = (n:number, offset:number) => {
        const j = side(i,n)
        return j >= 0 && get(j+offset).name.endsWith('rail')
      }
      const up = dirs.findIndex((_,n) => track(n,layer) && at(n).full)
      const [north,east,south,west] = dirs.map((_,n) => track(n,0) || track(n,-layer))
      let shape = east || west ? 'east_west' : 'north_south'
      if (up >= 0) shape = 'ascending_' + dirs[up]
      else if (a.name === 'rail' && north !== south && east !== west)
        shape = (north ? 'north_' : 'south_') + (east ? 'east' : 'west')
      put(i,a,{shape})
    } else if (/^(wheat|carrots|potatoes|beetroots|nether_wart|melon_stem|pumpkin_stem|torchflower_crop)$/.test(a.name)) {
      const soil = a.name === 'nether_wart' ? 'soul_sand' : 'farmland'
      if (!draft && i >= layer && get(i-layer).name !== soil) throw support(`${a.name} needs ${soil}.`, i, i-layer)
    } else if (/_hanging_sign$/.test(a.name) && !a.name.includes('_wall_')) {
      const above = get(i+layer)
      if (!draft && i+layer < ids.length && !above.full && !above.name.endsWith('_hanging_sign') && above.name !== 'chain')
        throw support('Hanging sign needs overhead support.', i, i+layer)
    } else if (/_(sign|banner)$/.test(a.name) && !a.name.includes('_wall_')) {
      if (!draft && i >= layer && get(i-layer).name === 'air') throw support(`${a.name} needs a supporting block.`, i, i-layer)
    } else if (a.gate && !p.in_wall && (at(a.f+1).wall || at(a.f+3).wall)) {
      put(i, a, { in_wall: 'true' })
    } else if (a.fence || a.pane || a.wall) {
      const above = get(i + layer), fields: Fields = {}
      const covered = above.full || (above.stair && above.p.half !== 'top') ||
        (above.name.endsWith('_slab') && above.p.type !== 'top')
      const arms = dirs.map((dir, n) => {
        const link = connects(a, at(n), n)
        const tall = covered || (above.wall && above.p[dir] === 'tall')
        fields[dir] = p[dir] ?? (a.wall ? (link ? tall ? 'tall' : 'low' : 'none') : String(link))
        return fields[dir] !== 'none'
      })
      if (a.wall) {
        const line = arms[0] === arms[2] && arms[1] === arms[3] && arms[0] !== arms[1]
        fields.up = p.up ?? String(!line || above.p.up === 'true' || /torch|lantern/.test(above.name))
      }
      put(i, a, fields)
    } else if (/^(soul_)?(lantern|torch)$/.test(a.name)) {
      if (protectedCells?.has(i)) continue
      const below = get(i - layer), above = get(i + layer)
      const floor = below.full || below.fence || below.wall || below.p.type === 'top' || (below.p.half === 'top' && below.p.open !== 'true')
      const ceiling = supportsLantern(above)
      // A bottom-layer fixture can rest on terrain outside the schematic.
      const torch = a.name.endsWith('torch')
      if (!draft && i >= layer && !floor && (torch || !ceiling)) {
        const pos = `${i % w}, ${Math.floor(i / layer)}, ${Math.floor((i % layer) / w)}`
        const support = torch ? 'directly below' : 'directly below or above'
        const message = `${a.name} at (${pos}) needs a supporting block ${support}.`
        const hang = !torch && ids[i+layer] === 0 && (p.hanging === 'true' || ids[i-layer] !== 0)
        const target = hang ? i+layer : i-layer
        if (ids[target] !== 0) throw new SupportError(message)
        fixtures ??= new SupportError(message)
        fixtures.fixtures.set(target, hang ? 'chain' : 'stone')
        if (fixtures.fixtures.size >= 1024) throw fixtures
        continue
      }
      if (torch) continue
      if (ceiling && !floor && p.hanging !== 'true') put(i, a, { hanging: 'true' })
      if (floor && !ceiling && p.hanging === 'true') put(i, a, { hanging: 'false' })
    } else if (a.name === 'ladder' || a.name.endsWith('wall_torch') || /_wall_(sign|banner)$/.test(a.name)) {
      const backing = (dir: number) => {
        const b = at(dir + 2)
        return b.full || (b.stair && b.f === dir)
      }
      const dir = p.facing ? a.f : dirs.findIndex((_, n) => backing(n))
      if (dir >= 0 && backing(dir)) put(i, a, { facing: dirs[dir] })
      else if (!draft) throw support(`${a.name} needs a solid backing opposite its facing.`, i, ...(p.facing ? [side(i, a.f+2)] : dirs.map((_, n) => side(i, n))))
    }
  }
  if (fixtures) throw fixtures
  return pairedDoors
}
