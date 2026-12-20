import { fluid } from './fluids.ts'
import { block, faceTexture, hinged } from './blocks.ts'
import type { Schematic } from './schematic.ts'

export interface Batch {
  tiles: string[]
  group: number
  beams?: [number, number, number][]
  wind?: boolean
  waterDepth?: Uint8Array
  hinges?: Uint32Array // triples: cell, part, float offset of quad
  vertices: Float32Array
}
const faces = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
]
const corners = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
]
export const stride = 14
// Spread light through empty and translucent cells, stopping at solid walls.
// Scanning both ways for each axis keeps the field bounded even for large builds.
function irradiance(ids: Uint16Array, types: ReturnType<typeof block>[], w: number, d: number,
  emitters: boolean[], strength: number) {
  const light = new Uint8Array(ids.length)
  if (!emitters.some(Boolean)) return light
  for (let i = 0; i < ids.length; i++) if (emitters[ids[i]]) light[i] = strength
  for (const dir of [1, -1]) {
    for (let i = dir > 0 ? 0 : ids.length - 1; i >= 0 && i < ids.length; i += dir) {
      if (ids[i] && types[ids[i]].solid) continue
      const x = i % w,
        z = Math.floor(i / w) % d
      const a = x === (dir > 0 ? 0 : w - 1) ? 0 : light[i - dir]
      const b = z === (dir > 0 ? 0 : d - 1) ? 0 : light[i - dir * w]
      const c = light[i - dir * w * d] ?? 0
      light[i] = Math.max(light[i], a - 1, b - 1, c - 1)
    }
  }
  return light
}
export function mesh({ width: w, height: h, length: d, palette, ids }: Schematic) {
  const fluids = palette.map(fluid)
  // Invisible barriers stay in the physics grid but must not cull adjacent faces.
  const barriers = palette.map(name => /^barrier(\[|$)/.test(name))
  if (barriers.some(Boolean)) ids = ids.map(id => barriers[id] ? 0 : id)
  const types = palette.map(block)
  const movable = palette.map(hinged)
  const hinges: number[][] = [[], [], [], []]
  const batches: Batch[] = []
  const depths: number[] = []
  const tiles: string[] = []
  const indices = new Map<string, number>()
  const used = new Set(ids)
  const surfaces = types.map((type, i) => {
    if (!i || !used.has(i)) return []
    const name = palette[i].split('[')[0]
    const keys = faces.map((_, face) => faceTexture(palette[i], face))
    return type.parts.map(({ paint }) => keys.map((faceKey) => {
      const key = paint.name === name ? faceKey : paint.name
      if (!indices.has(key)) {
        if (tiles.length >= 4096) return 0
        indices.set(key, tiles.push(key) - 1)
      }
      return indices.get(key)!
    }))
  })
  const columns = Math.ceil(Math.sqrt(tiles.length))
  const lamps = types.map(t => t.group === 3)
  const light = lamps.some((yes,id) => yes && used.has(id))
    ? irradiance(ids, types, w, d, lamps, 7) : new Uint8Array(0)
  const lava = fluids.map(f => f?.kind === 'lava')
  const heat = lava.some((yes, id) => yes && used.has(id))
    ? irradiance(ids, types, w, d, lava, 10) : undefined
  // Write directly into uploadable batches. Only the final partial batch needs trimming.
  // WebGL 2 reserves Uint16 index 65535 for primitive restart, so only 16383 whole quads fit.
  const batchSize = stride * 4 * Math.min(16383, Math.max(64, ids.length))
  const buffers = [0, 1, 2, 3].map(() => new Float32Array(0))
  const offsets = [0, 0, 0, 0]
  let wind = false
  function flush(group: number) {
    if (offsets[group]) batches.push({
      hinges: hinges[group].length ? new Uint32Array(hinges[group].splice(0)) : undefined,
      tiles, group, wind: group === 0 && wind,
      vertices: offsets[group] === batchSize ? buffers[group] : buffers[group].slice(0, offsets[group]),
      waterDepth: group === 2 ? new Uint8Array(depths.splice(0)) : undefined,
    })
    if (group === 0) wind = false
    buffers[group] = new Float32Array(0)
    offsets[group] = 0
  }
  const at = (x: number, y: number, z: number) =>
    x < 0 || x >= w || y < 0 || y >= h || z < 0 || z >= d ? 0 : ids[x + w * (z + y * d)]
  const solid = (coord: number[]) => {
    const id = at(coord[0], coord[1], coord[2])
    return id && types[id].solid ? 1 : 0
  }
  // Shared corners must move together, except where foliage meets a rigid block.
  function freeCorner(x: number, y: number, z: number) {
    for (let a = x - 1; a <= x; a++)
      for (let b = y - 1; b <= y; b++)
        for (let c = z - 1; c <= z; c++) {
          const id = at(a, b, c)
          if (id && types[id].solid) return false
        }
    return true
  }
  const beams: NonNullable<Batch['beams']> = []
  const beacon = palette.indexOf('beacon')
  const mineral = palette.map(name => /^(iron|gold|diamond|emerald|netherite)_block$/.test(name))
  function activeBeacon(i: number, x: number, z: number) {
    if (i < w * d || x === 0 || z === 0 || x === w - 1 || z === d - 1) return false
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++)
        if (!mineral[ids[i - w * d + dz * w + dx]]) return false
    for (let j = i + w * d; j < ids.length; j += w * d) {
      const id = ids[j]
      if (id && palette[id] !== 'bedrock' && (types[id].solid || palette[id] === 'tinted_glass')) return false
    }
    return true
  }
  let total = 0
  for (let i = 0; i < ids.length; i++) {
    if (!ids[i]) continue
    const x = i % w,
      y = Math.floor(i / (w * d)),
      z = Math.floor(i / w) % d
    if (ids[i] === beacon && activeBeacon(i, x, z))
      beams.push([x + 0.5 - w / 2, y + 13 / 16 - h / 2, z + 0.5 - d / 2])
    const b = types[ids[i]], liquid = fluids[ids[i]]
    const height = !liquid || liquid.level >= 8 || fluids[ids[i + w * d]]?.kind === liquid.kind
      ? 1 : (8 - liquid.level) / 9
    // Project a wave along the local level gradient, or downward on falls.
    const depth = (id: number) => {
      const f = fluids[id]
      return f && f.kind === liquid?.kind ? 8 - f.level % 8 : 0
    }
    const dx = liquid ? Math.sign(depth(at(x - 1, y, z)) - depth(at(x + 1, y, z))) : 0
    const dz = liquid ? Math.sign(depth(at(x, y, z - 1)) - depth(at(x, y, z + 1))) : 0
    // A shared brightness keeps coplanar faces continuous; retain fluid variation.
    const brightness = liquid ? 1.07 + ((Math.imul(i ^ (i >>> 11), 0x9e3779b1) >>> 0) / 2 ** 32 - 0.5) * 0.22 : 1.07
    for (const [part, { lo, hi, paint }] of b.parts.entries())
      for (let face = 0; face < 6; face++) {
        const normal = faces[face],
          axis = face >> 1
        const next = [x + normal[0], y + normal[1], z + normal[2]]
        const id = at(next[0], next[1], next[2])
        const neighbor = fluids[id]
        const lip = liquid && neighbor?.kind === liquid.kind && axis !== 1
          ? (neighbor.level >= 8 || fluids[at(next[0], y + 1, next[2])]?.kind === liquid.kind
            ? 1 : (8 - neighbor.level) / 9) : 0
        const edge = face % 2 === 0 ? hi[axis] : lo[axis]
        if (
          id && !movable[ids[i]] &&
          edge === (face % 2 === 0 ? 1 : 0) &&
          (!lip || lip >= height) &&
          !(neighbor && !liquid && axis !== 1) &&
          (types[id].solid || (types[id].full && types[id].group === b.group && (!types[id].leaves || b.leaves)))
        )
          continue
        if (++total > 750000) throw Error('Preview requires more than 750,000 visible faces; the geometry budget was exhausted.')
        const group = paint.group, tile = surfaces[ids[i]][part][face]
        if (!buffers[group].length) buffers[group] = new Float32Array(batchSize)
        if (movable[ids[i]]) hinges[group].push(i, part, offsets[group])
        const out = buffers[group]
        // Negative spill selects the hotter lava tint without enlarging vertex buffers.
        const sample = i + normal[0] + normal[1] * w * d + normal[2] * w
        const warmth = ((heat?.[sample] ?? 0) / 10) ** 3
        const ordinary = ((light[sample] ?? 0) / 7) ** 3
        const spill = group === 3 || next[0] < 0 || next[0] >= w || next[2] < 0 || next[2] >= d
          ? 0 : warmth > 0 && warmth >= ordinary ? -warmth : ordinary
        // Cyclic axes give a consistent outward winding; flip on negative faces.
        const u = (axis + 1) % 3,
          v = (axis + 2) % 3
        const point = [0, 0, 0]
        point[axis] = edge
        if (group === 2) {
          let column = 1
          while (column < 16 && fluids[ids[i - column * w * d]]?.kind === 'water') column++
          depths.push(column, column, column, column)
        }
        for (const [a, c] of corners) {
          const right = face % 2 ? 1 - a : a
          point[u] = right ? hi[u] : lo[u]
          point[v] = c ? hi[v] : lo[v]
          let ao = 1
          if (b.full) {
            const du = right ? 1 : -1,
              dv = c ? 1 : -1
            next[u] += du
            const left = solid(next)
            next[v] += dv
            const diagonal = solid(next)
            next[u] -= du
            const up = solid(next)
            next[v] -= dv
            ao = [1, 0.77, 0.54, 0.34][left && up ? 3 : left + diagonal + up]
          }
          // Project block-local positions, not quad corners: partial shapes crop the tile.
          const [px, py, pz] = point
          // Opaque blocks can reuse the fluid flow channel as a wind mask.
          const sway = b.leaves && freeCorner(x + px, y + py, z + pz)
          if (sway) wind = true
          let s = face === 0 ? 1 - pz : face === 1 ? pz : face === 5 ? 1 - px : px
          let t = axis === 1 ? (face === 2 ? 1 - pz : pz) : py
          if ((b.axis === 'x' && axis !== 0) || (b.axis === 'z' && axis === 0))
            [s, t] = [1 - t, s]
          out.set([
            x + point[0] - w / 2,
            y + (point[1] ? point[1] * height : lip) - h / 2,
            z + point[2] - d / 2,
            normal[0],
            normal[1],
            normal[2],
            brightness,
            brightness,
            brightness,
            ((tile % columns) + 0.25 + s * 0.5) / columns,
            1 - (Math.floor(tile / columns) + 0.75 - t * 0.5) / columns,
            ao,
            spill,
            !liquid ? Number(sway) : liquid.kind === 'lava' && liquid.level >= 8 ? -1 : 4096 + (liquid.level >= 8 ? -y - py :
              (dx || dz ? dx : 0.45) * (x + px) + (dz || dx ? dz : 0.7) * (z + pz)),
          ], offsets[group])
          offsets[group] += stride
        }
        if (offsets[group] === batchSize) flush(group)
      }
  }
  buffers.forEach((_, group) => flush(group))
  if (beams.length && batches.length) batches[0].beams = beams
  return batches
}
