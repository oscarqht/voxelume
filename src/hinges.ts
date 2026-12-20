import { Box3, Matrix4, Ray, Vector3, type InterleavedBuffer } from 'three'
import { block, hinged } from './blocks.ts'
import { eyes, height, radius, type Position, type World } from './movement.ts'
import { stride, type Batch } from './mesh.ts'

type Parts = ReturnType<typeof block>['parts']
type Quad = { source: Float32Array; buffer: InterleavedBuffer; part: number; offset: number }
const reach = 3.5
const opened = (state: string) => state.includes('open=true')
function flipped(state: string) {
  if (state.includes('open=')) return state.replace(/open=(true|false)/, `open=${!opened(state)}`)
  return state.endsWith(']') ? state.slice(0, -1) + ',open=true]' : state + '[open=true]'
}

// Match the north-facing sixteenth-block models in blocks.ts. Rotate the hinge
// axis and pivot into the placed orientation, then swing from the source pose.
export function swing(state: string, part: number, amount: number) {
  const gate = state.includes('_fence_gate'), trap = state.includes('_trapdoor')
  const right = gate ? part >= 4 : state.includes('hinge=right')
  const top = state.includes('half=top')
  const turn = ['north','east','south','west'].indexOf(state.match(/facing=(\w+)/)?.[1] ?? 'north')
  const axis = trap ? new Vector3(1,0,0) : new Vector3(0,1,0)
  const pivot = gate ? new Vector3(right ? 15 : 1, 0, 8)
    : new Vector3(right ? 14.5 : 1.5, top ? 14.5 : 1.5, 14.5)
  for (let n = 0; n < turn; n++) {
    pivot.set(16 - pivot.z, pivot.y, pivot.x)
    axis.set(-axis.z, axis.y, axis.x)
  }
  pivot.divideScalar(16)
  const sign = (trap ? top : right) ? -1 : 1
  const angle = gate && part % 4 === 0 ? 0 : sign * (opened(state) ? -1 : 1) * amount * Math.PI / 2
  const matrix = new Matrix4().makeRotationAxis(axis, angle)
  return matrix.setPosition(pivot.clone().sub(pivot.applyMatrix4(matrix)))
}

export function hinges(world: World, overrides: Map<number, Parts>) {
  const { width: w, height: h, length: d, ids, palette } = world
  const source = (i: number) => palette[ids[i]]
  const cell = (i: number) => new Vector3(i % w, Math.floor(i / (w*d)), Math.floor(i/w) % d)
  const cache = new Map<string, Parts>()
  function shapes(state: string) {
    if (!cache.has(state)) cache.set(state, block(state).parts)
    return cache.get(state)!
  }
  const quads = new Map<number, Quad[]>()
  const changed = new Set<number>()
  const state = (i: number) => changed.has(i) ? flipped(source(i)) : source(i)
  const box = new Box3(), hit = new Vector3()
  function target(pos: Position, direction: Vector3) {
    const origin = new Vector3(pos.x, pos.y + eyes, pos.z)
    const ray = new Ray(origin, direction)
    const end = ray.at(reach, new Vector3())
    const min = origin.clone().min(end).floor().max(new Vector3())
    const max = origin.clone().max(end).floor().min(new Vector3(w-1,h-1,d-1))
    let nearest = reach, found: number | undefined
    for (let y = min.y; y <= max.y; y++) for (let z = min.z; z <= max.z; z++)
      for (let x = min.x; x <= max.x; x++) {
        const i = x + w * (z + y*d)
        if (!ids[i] || /^(water|lava)(?:\[|$)/.test(source(i))) continue
        for (const { lo, hi } of overrides.get(i) ?? shapes(source(i))) {
          box.min.set(x+lo[0],y+lo[1],z+lo[2])
          box.max.set(x+hi[0],y+hi[1],z+hi[2])
          if (!ray.intersectBox(box, hit)) continue
          const distance = origin.distanceTo(hit)
          if (distance >= nearest) continue
          nearest = distance
          found = hinged(source(i)) ? i : undefined
        }
      }
    return found
  }
  function draw(i: number, fraction: number) {
    const offset = cell(i).sub(new Vector3(w/2,h/2,d/2))
    const v = new Vector3(), matrices = new Map<number, Matrix4>()
    for (const { buffer, source: data, part, offset: start } of quads.get(i) ?? []) {
      if (!matrices.has(part)) matrices.set(part, swing(source(i), part, fraction))
      const matrix = matrices.get(part)!
      for (let j = start; j < start + 4*stride; j += stride) {
        v.fromArray(data,j).sub(offset).applyMatrix4(matrix).add(offset).toArray(buffer.array,j)
        v.fromArray(data,j+3).transformDirection(matrix).toArray(buffer.array,j+3)
      }
      buffer.addUpdateRange(start, 4*stride)
      buffer.needsUpdate = true
    }
  }
  function bind(batches: Batch[], buffers: InterleavedBuffer[]) {
    quads.clear()
    batches.forEach(({ hinges, vertices }, index) => {
      if (!hinges) return
      for (let j = 0; j < hinges.length; j += 3) {
        const i = hinges[j]
        if (!quads.has(i)) quads.set(i, [])
        quads.get(i)!.push({ source: vertices, buffer: buffers[index], part: hinges[j+1], offset: hinges[j+2] })
      }
    })
    for (const i of changed) draw(i, 1)
  }
  let motion: { cells: number[]; time: number } | undefined
  function occupied(i: number, pos: Position) {
    const p = cell(i)
    return shapes(flipped(state(i))).some(({ lo, hi }) =>
      pos.x + radius > p.x + lo[0] && pos.x - radius < p.x + hi[0] &&
      pos.z + radius > p.z + lo[2] && pos.z - radius < p.z + hi[2] &&
      pos.y + height > p.y + lo[1] && pos.y + 1e-5 < p.y + hi[1])
  }
  function toggle(i: number, pos: Position) {
    if (motion || !hinged(source(i))) return false
    const cells = [i], name = source(i).split('[')[0]
    if (name.endsWith('_door')) {
      const upper = source(i).includes('half=upper'), other = i + (upper ? -1 : 1)*w*d
      if (source(other)?.split('[')[0] === name && source(other).includes(upper ? 'half=lower' : 'half=upper'))
        cells.push(other)
    }
    if (cells.some(j => occupied(j, pos))) return false
    motion = { cells, time: 0 }
    return true
  }
  function step(dt: number, pos: Position) {
    if (!motion) return false
    const { cells } = motion
    // Retain support/obstruction until the swing completes. Recheck the destination
    // in case the player moved into it during the animation.
    const blocked = cells.some(i => occupied(i, pos))
    const t = blocked ? 0 : Math.min(1, (motion.time += dt) / 0.2)
    const eased = t*t*(3-2*t)
    for (const i of cells) {
      draw(i, changed.has(i) ? 1-eased : eased)
      if (t === 1) {
        if (changed.delete(i)) overrides.delete(i)
        else {
          changed.add(i)
          overrides.set(i, shapes(state(i)))
        }
      }
    }
    if (blocked || t === 1) motion = undefined
    return true
  }
  return { bind, target, toggle, step, open: (i: number) => opened(state(i)), get busy() { return !!motion } }
}
