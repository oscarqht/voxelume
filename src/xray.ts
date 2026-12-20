import * as T from 'three'
import type { Schematic } from './schematic.ts'

// Trace the first occupied cell from each side and above. Unlike flood fill,
// an open door exposes only its own sightline, not the entire room.
export function exterior({ width: w, height: h, length: d, ids, palette }: Schematic) {
  const shell = new Uint8Array(ids.length)
  const solid = palette.map((name, i) => i !== 0 && !/^(barrier|water|lava)(\[|$)/.test(name))
  const layer = w * d
  let floor = 0
  while (floor < ids.length && !solid[ids[floor]]) floor++
  floor -= floor % layer
  function trace(start: number, step: number, count: number) {
    for (let i = start; count > 0; i += step, count--) {
      if (!solid[ids[i]]) continue
      // A roof spans air. Don't strip the tops of ground-level furniture.
      if (step === -layer && solid[ids[i - layer]]) break
      // Keep isolated props and columns opaque, even in an open courtyard.
      const x = i % w, z = Math.floor(i / w) % d
      if ((x && solid[ids[i - 1]]) || (x + 1 < w && solid[ids[i + 1]]) ||
          (z && solid[ids[i - w]]) || (z + 1 < d && solid[ids[i + w]])) shell[i] = 1
      break
    }
  }
  for (let base = floor + layer; base < ids.length; base += layer) {
    for (let z = 0; z < d; z++) {
      trace(base + z * w, 1, w)
      trace(base + z * w + w - 1, -1, w)
    }
    for (let x = 0; x < w; x++) {
      trace(base + x, w, d)
      trace(base + x + layer - w, -w, d)
    }
  }
  for (let i = 0; i < layer; i++) trace(ids.length - layer + i, -layer, h - floor / layer - 1)
  return shell
}

export function ghostExterior(model: T.Group, water: T.Material) {
  const ghost = new T.MeshBasicMaterial({
    transparent: true, depthWrite: false, opacity: .19, vertexColors: true, color: 0xbcefff,
  })
  const originals = new WeakMap<T.Mesh, { material: T.Material; indices: T.TypedArray }>()
  return (world?: Schematic) => {
    let shell: Uint8Array | undefined
    for (const child of model.children) {
      const m = child as T.Mesh
      if (m.material === water) continue
      const g = m.geometry, index = g.index!
      const original = originals.get(m)
      if (!world) {
        if (!original) continue
        index.array.set(original.indices)
        index.needsUpdate = true
        g.clearGroups()
        m.material = original.material
        originals.delete(m)
        continue
      }
      const material = (original?.material ?? m.material) as T.MeshStandardMaterial
      ghost.map = material.map
      if (original) continue
      shell ??= exterior(world)
      const { width: w, height: h, length: d } = world
      const pos = g.getAttribute('position'), normal = g.getAttribute('normal')
      const indices = index.array.slice()
      originals.set(m, { material, indices })
      // Quad centers nudged inside the face identify the owning voxel, even
      // for slabs. Partition only viewer indices, never shared vertex data.
      let inside = 0, outside = index.count
      for (let v = 0, j = 0; v < pos.count; v += 4, j += 6) {
        const x = Math.floor((pos.getX(v) + pos.getX(v + 2) + w) / 2 - normal.getX(v) * .001)
        const y = Math.floor((pos.getY(v) + pos.getY(v + 2) + h) / 2 - normal.getY(v) * .001)
        const z = Math.floor((pos.getZ(v) + pos.getZ(v + 2) + d) / 2 - normal.getZ(v) * .001)
        const fade = shell[x + w * (z + d * y)]
        if (fade) outside -= 6
        index.array.set(indices.subarray(j, j + 6), fade ? outside : inside)
        if (!fade) inside += 6
      }
      index.needsUpdate = true
      g.addGroup(0, inside, 0)
      g.addGroup(outside, index.count - outside, 1)
      m.material = [material, ghost]
    }
  }
}
