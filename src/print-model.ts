import { strToU8, zipSync } from 'fflate'
import { Vector3 } from 'three'
import { block, pigment } from './blocks.ts'
import type { Schematic } from './schematic.ts'

// Coordinate compression: split only at actual part boundaries. The shared
// planes keep neighboring partial faces conforming, even across stairs.
export function preparePrint({ ids, width, length, palette }: Schematic) {
  const shapes = palette.map(block)
  const cuts = [new Set<number>(), new Set<number>(), new Set<number>()]
  const colors: string[] = []
  const boxes: { low: number[]; high: number[]; color: number }[] = []
  let thin = Infinity,
    skipped = 0
  const limit = 'Too much detail for print preparation. Export a smaller selection or use GLB.'
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]
    if (!id || /^barrier\b/.test(palette[id])) continue
    if (/^(water|lava)\b/.test(palette[id])) {
      skipped++
      continue
    }
    const origin = [i % width, Math.floor(i / (width * length)), Math.floor(i / width) % length]
    for (const { lo, hi, paint } of shapes[id].parts) {
      if (boxes.length >= 300000) throw Error(limit)
      const low = origin.map((n, a) => n + lo[a]),
        high = origin.map((n, a) => n + hi[a])
      if (low.some((n, a) => n >= high[a])) {
        skipped++
        continue
      }
      low.forEach((n, a) => {
        cuts[a].add(n).add(high[a])
        thin = Math.min(thin, high[a] - n)
      })
      const hex = pigment(paint.name)
      if (!colors.includes(hex)) colors.push(hex)
      boxes.push({ low, high, color: colors.indexOf(hex) + 1 })
    }
  }
  if (!boxes.length) throw Error('No solid parts. Add solid blocks or export the visual model instead.')
  // Dense vegetation can introduce hundreds of distinct planes per axis.
  // Snap only oversized grids; retain half-block steps and give collapsed
  // details one printable cell rather than silently dropping the part.
  const simplified = cuts.reduce((n, axis) => n * (axis.size + 1), 1) > 8000000
  if (simplified) {
    cuts.forEach(axis => axis.clear())
    for (const { low, high } of boxes) {
      low.forEach((n, a) => {
        const end = high[a]
        low[a] = Math.round(n * 4) / 4
        high[a] = Math.round(end * 4) / 4
        if (low[a] === high[a]) {
          low[a] = Math.floor(2 * (n + end)) / 4
          high[a] = low[a] + 0.25
        }
        cuts[a].add(low[a]).add(high[a])
      })
    }
  }
  const planes = cuts.map((set) => [...set].sort((a, b) => a - b))
  const lookup = planes.map((p) => new Map(p.map((n, i) => [n, i + 1])))
  const [nx, ny, nz] = planes.map((p) => p.length + 1)
  if (nx * ny * nz > 8000000) throw Error(limit)
  const steps = [1, nx, nx * ny],
    grid = new Uint16Array(nx * ny * nz)
  for (const box of boxes) {
    const [x, y, z] = box.low.map((n, a) => lookup[a].get(n)!)
    const [X, Y, Z] = box.high.map((n, a) => lookup[a].get(n)!)
    for (let k = z; k < Z; k++)
      for (let j = y; j < Y; j++) {
        const offset = nx * (j + ny * k)
        grid.fill(box.color, offset + x, offset + X)
      }
  }
  const [xs, ys, zs] = planes
  const size = [xs, zs, ys].map((p) => p[p.length - 1] - p[0])
  const points: Vector3[] = [],
    indices = new Map<number, number>()
  function vertex(i: number) {
    if (!indices.has(i)) {
      // Rotate Y-up to Z-up without mirroring and put the base on the bed.
      const x = xs[(i % nx) - 1],
        y = ys[(Math.floor(i / nx) % ny) - 1],
        z = zs[Math.floor(i / (nx * ny)) - 1]
      indices.set(i, points.push(new Vector3(x - xs[0], zs[zs.length - 1] - z, y - ys[0])) - 1)
    }
    return indices.get(i)!
  }
  const faces: number[][] = [],
    edges = new Map<number, number>()
  let components = 0
  const seen = new Uint8Array(grid.length),
    stack: number[] = []
  for (let start = 0; start < grid.length; start++) {
    if (!grid[start] || seen[start]) continue
    components++
    stack.push(start)
    seen[start] = 1
    while (stack.length) {
      const i = stack.pop()!
      for (let a = 0; a < 3; a++)
        for (const sign of [-1, 1]) {
          const next = i + steps[a] * sign
          if (grid[next]) {
            if (!seen[next]) {
              stack.push(next)
              seen[next] = 1
            }
            continue
          }
          if (faces.length >= 500000) throw Error(limit)
          const base = sign > 0 ? next : i,
            u = steps[(a + 1) % 3],
            v = steps[(a + 2) % 3]
          const quad = [base, base + u, base + u + v, base + v].map(vertex)
          if (sign < 0) quad.reverse()
          quad.forEach((p, k) => {
            const q = quad[(k + 1) % 4],
              key = Math.min(p, q) * grid.length + Math.max(p, q)
            edges.set(key, (edges.get(key) ?? 0) + 1)
          })
          const [p, q, r, s] = quad,
            color = grid[i] - 1
          faces.push([p, q, r, color], [p, r, s, color])
        }
    }
  }
  const warnings: string[] = []
  if (simplified) warnings.push('Fine details simplified to a quarter-block grid. Check small parts before printing.')
  if (skipped) warnings.push(`${skipped} liquid or flat details omitted.`)
  if (components > 1)
    warnings.push(`${components} disconnected solids. Check for floating parts or add supports.`)
  if ([...edges.values()].some((n) => n !== 2))
    warnings.push('Non-manifold edges. Repair touching parts in your slicer.')
  return { points, faces, colors, size, thin, warnings, components }
}

export type PrintModel = ReturnType<typeof preparePrint>
export function printFile({ points, faces, colors }: PrintModel, scale: number, stl: boolean) {
  const vertices = points.map((p) => p.clone().multiplyScalar(scale))
  if (stl) {
    const bytes = new Uint8Array(84 + 50 * faces.length),
      view = new DataView(bytes.buffer)
    view.setUint32(80, faces.length, true)
    const n = new Vector3(),
      edge = new Vector3()
    let cursor = 84
    for (const [i, j, k] of faces) {
      const a = vertices[i],
        b = vertices[j],
        c = vertices[k]
      n.subVectors(b, a).cross(edge.subVectors(c, a)).normalize()
      for (const p of [n, a, b, c])
        for (const value of p) {
          view.setFloat32(cursor, value, true)
          cursor += 4
        }
      cursor += 2
    }
    return bytes
  }
  const model = `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
    <resources><m:colorgroup id="1">${colors.map((c) => `<m:color color="#${c.toUpperCase()}"/>`).join('')}</m:colorgroup>
    <object id="2" type="model" pid="1" pindex="0"><mesh><vertices>${vertices.map((p) => `<vertex x="${p.x}" y="${p.y}" z="${p.z}"/>`).join('')}</vertices>
    <triangles>${faces.map(([a, b, c, m]) => `<triangle v1="${a}" v2="${b}" v3="${c}" pid="1" p1="${m}" p2="${m}" p3="${m}"/>`).join('')}</triangles></mesh></object></resources>
    <build><item objectid="2"/></build></model>`
  return zipSync({
    '[Content_Types].xml': strToU8(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
    ),
    '3D/3dmodel.model': strToU8(model),
  })
}
