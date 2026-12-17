import { block, faceTexture } from './blocks.ts'
import type { Schematic } from './schematic.ts'

export interface Batch {
  tiles: string[]
  group: number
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
export const stride = 13
// Spread light through empty and translucent cells, stopping at solid walls.
// Scanning both ways for each axis keeps the field bounded even for large builds.
function irradiance(ids: Uint16Array, types: ReturnType<typeof block>[], w: number, d: number) {
  const light = new Uint8Array(ids.length)
  if (!types.some((t) => t.group === 3)) return light
  for (let i = 0; i < ids.length; i++) if (ids[i] && types[ids[i]].group === 3) light[i] = 7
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
  const types = palette.map(block)
  const batches: Batch[] = []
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
  const light = irradiance(ids, types, w, d)
  const buffers = [0, 1, 2, 3].map(() => [] as number[])
  function flush(group: number) {
    if (buffers[group].length) batches.push({ tiles, group, vertices: new Float32Array(buffers[group]) })
    buffers[group] = []
  }
  const at = (x: number, y: number, z: number) =>
    x < 0 || x >= w || y < 0 || y >= h || z < 0 || z >= d ? 0 : ids[x + w * (z + y * d)]
  const solid = (coord: number[]) => {
    const id = at(coord[0], coord[1], coord[2])
    return id && types[id].solid ? 1 : 0
  }
  let total = 0
  for (let i = 0; i < ids.length; i++) {
    if (!ids[i]) continue
    const x = i % w,
      y = Math.floor(i / (w * d)),
      z = Math.floor(i / w) % d
    const b = types[ids[i]]
    const brightness =
      1.07 + ((Math.imul(i ^ (i >>> 11), 0x9e3779b1) >>> 0) / 2 ** 32 - 0.5) * (b.leaves ? 0.55 : 0.22)
    for (const [part, { lo, hi, paint }] of b.parts.entries())
      for (let face = 0; face < 6; face++) {
        const normal = faces[face],
          axis = face >> 1
        const next = [x + normal[0], y + normal[1], z + normal[2]]
        const id = at(next[0], next[1], next[2])
        const edge = face % 2 === 0 ? hi[axis] : lo[axis]
        if (
          id &&
          edge === (face % 2 === 0 ? 1 : 0) &&
          (types[id].solid || (types[id].full && types[id].group === b.group && (!types[id].leaves || b.leaves)))
        )
          continue
        if (++total > 750000) throw Error('More than 750,000 visible faces. Try a smaller selection.')
        const group = paint.group, tile = surfaces[ids[i]][part][face]
        const out = buffers[group]
        const spill =
          group === 3 || next[0] < 0 || next[0] >= w || next[2] < 0 || next[2] >= d
            ? 0
            : ((light[i + normal[0] + normal[1] * w * d + normal[2] * w] ?? 0) / 7) ** 3
        // Cyclic axes give a consistent outward winding; flip on negative faces.
        const u = (axis + 1) % 3,
          v = (axis + 2) % 3
        const point = [0, 0, 0]
        point[axis] = edge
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
          let s = face === 0 ? 1 - pz : face === 1 ? pz : face === 5 ? 1 - px : px
          let t = axis === 1 ? (face === 2 ? 1 - pz : pz) : py
          if ((b.axis === 'x' && axis !== 0) || (b.axis === 'z' && axis === 0))
            [s, t] = [1 - t, s]
          out.push(
            x + point[0] - w / 2,
            y + point[1] - h / 2,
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
          )
        }
        if (out.length >= stride * 4 * 16384) flush(group)
      }
  }
  buffers.forEach((_, group) => flush(group))
  return batches
}
