import { block } from './blocks.ts'
import type { Schematic } from './schematic.ts'

export type Mode = 'orbit' | 'walk' | 'fly'
export type Position = { x: number; y: number; z: number }
export type World = Schematic & { spawn: Position }
export type Motion = { right: number; forward: number; lift: number; jump: boolean; fast: boolean; boost?: boolean }
export const radius = 0.28,
  height = 1.8,
  step = 0.51,
  epsilon = 0.00001
export const eyes = 1.62
const jumpSpeed = 7.4

function shapes(palette: string[]) {
  return palette.map((state, id) => {
    const name = state.split('[')[0]
    if (
      !id ||
      /^(water|lava|grass|short_grass|tall_grass|fern|wheat|vine|poppy|allium|dandelion|cornflower|peony|sunflower|rose_bush|lever|redstone_wire)$|tulip|daisy|orchid|torch|button|_rail$/.test(
        name,
      )
    )
      return []
    return block(state).parts
  })
}

// Run once in the worker. Seek an exposed, walkable position near the front
// of the occupied bounds, preferring paths to tree crowns and railings.
export function spawnPoint(s: Schematic): Position {
  const { ids, width: w, length: d, height: h, palette } = s,
    boxes = shapes(palette)
  const penalty = palette.map((name) =>
    /leaves|fence|wall|lantern/.test(name) ? 14 : /dirt_path|gravel/.test(name) ? -3 : 0,
  )
  let left = w,
    right = 0,
    back = d,
    front = 0,
    low = h
  for (let i = 0; i < ids.length; i++)
    if (ids[i]) {
      const x = i % w,
        z = Math.floor(i / w) % d
      left = Math.min(left, x)
      right = Math.max(right, x)
      back = Math.min(back, z)
      front = Math.max(front, z)
      low = Math.min(low, Math.floor(i / (w * d)))
    }
  const tx = (left + right + 1) / 2,
    tz = front + 0.5 - Math.min(3, Math.floor((front - back) * 0.1))
  let best = Infinity,
    start = { x: tx, y: low + 1, z: tz }
  for (let z = back; z <= front; z++)
    for (let x = left; x <= right; x++) {
      const dist = Math.hypot(x + 0.5 - tx, z + 0.5 - tz)
      if (dist - 3 >= best) continue
      for (let y = h - 1; y >= low; y--) {
        const id = ids[x + w * (z + y * d)]
        if (!id || !boxes[id].length) continue
        let top = 0
        for (const { hi, lo } of boxes[id])
          if (
            lo[0] < 0.5 + radius &&
            hi[0] > 0.5 - radius &&
            lo[2] < 0.5 + radius &&
            hi[2] > 0.5 - radius
          )
            top = Math.max(top, hi[1])
        if (!top) continue
        const score = dist + penalty[id] + (y - low) * 0.35
        if (score < best) {
          best = score
          start = { x: x + 0.5, y: y + top, z: z + 0.5 }
        }
        break
      }
    }
  return start
}

// Feet and velocity are in schematic coordinates (one block per metre).
export function player(world: World, floorY = 0) {
  const { width: w, height: h, length: d, ids, spawn } = world
  let boxes = shapes(world.palette)
  const overrides = new Map<number, typeof boxes[number]>()
  const pos = { ...spawn }
  let velocity = 0,
    grounded = true
  function place(position: Position) {
    Object.assign(pos, position)
    velocity = 0
    grounded = obstacle(pos.x, pos.y - epsilon, pos.z) !== -Infinity
  }
  function reset() {
    place(spawn)
  }
  // Highest intersecting surface, including the two separate halves of stairs.
  function obstacle(px: number, py: number, pz: number, body = height) {
    if (boxes.length !== world.palette.length) boxes = shapes(world.palette)
    let top = py < floorY ? floorY : -Infinity
    for (let y = Math.max(0, Math.floor(py)); y < Math.min(h, py + body); y++)
      for (let z = Math.max(0, Math.floor(pz - radius)); z < Math.min(d, pz + radius); z++)
        for (let x = Math.max(0, Math.floor(px - radius)); x < Math.min(w, px + radius); x++) {
          const cell = x + w * (z + y * d)
          for (const { lo, hi } of overrides.get(cell) ?? boxes[ids[cell]]) {
            if (
              px + radius <= x + lo[0] ||
              px - radius >= x + hi[0] ||
              pz + radius <= z + lo[2] ||
              pz - radius >= z + hi[2]
            )
              continue
            if (py + epsilon < y + hi[1] && py + body - epsilon > y + lo[1])
              top = Math.max(top, y + hi[1])
          }
        }
    return top
  }
  function horizontal(axis: 'x' | 'z', amount: number, autoJump: boolean) {
    if (!amount) return
    const before = pos[axis]
    pos[axis] += amount
    const top = obstacle(pos.x, pos.y, pos.z)
    if (top === -Infinity) return
    if (grounded && top - pos.y <= step && obstacle(pos.x, top, pos.z) === -Infinity) {
      pos.y = top
      return
    }
    const rise = top - pos.y
    const clearLanding = autoJump && grounded && rise > step && rise <= 1 + epsilon &&
      obstacle(pos.x, top, pos.z) === -Infinity
    pos[axis] = before
    if (clearLanding && obstacle(pos.x, pos.y, pos.z, height + rise) === -Infinity) {
      velocity = jumpSpeed
      grounded = false
    }
  }
  function walk(dx: number, dz: number, autoJump = false) {
    horizontal('x', dx, autoJump)
    horizontal('z', dz, autoJump)
  }
  function land() {
    velocity = 0
    pos.y = Math.max(pos.y, floorY)
    if (obstacle(pos.x, pos.y, pos.z) !== -Infinity) {
      reset()
      return
    }
    // Returning from flight: land immediately instead of falling from altitude.
    for (let y = Math.min(pos.y, h); y >= floorY; y--) {
      const ground = obstacle(pos.x, y - 1, pos.z, 1)
      if (ground !== -Infinity) {
        pos.y = ground
        grounded = true
        return
      }
    }
    pos.y = floorY
    grounded = true
  }
  function move(input: Motion, yaw: number, dt: number, flying: boolean, vr = false) {
    const { right, forward, lift, fast, jump } = input
    const speed = (flying ? (vr ? 3 : 6) : vr ? 1.8 : 4.3) * (input.boost ? 5 : fast ? 2 : 1)
    const distance = (speed * dt) / Math.max(1, Math.hypot(right, forward, flying ? lift : 0))
    const dx = (right * Math.cos(yaw) - forward * Math.sin(yaw)) * distance
    const dz = (-right * Math.sin(yaw) - forward * Math.cos(yaw)) * distance
    if (flying) {
      pos.x += dx
      pos.z += dz
      pos.y += lift * distance
      velocity = 0
      grounded = false
      return
    }
    if (jump && grounded) {
      velocity = jumpSpeed
      grounded = false
    }
    // Substep so even a slow frame cannot tunnel through a thin wall.
    const steps = Math.max(1, Math.ceil(dt * 120))
    for (let n = 0; n < steps; n++) {
      walk(dx / steps, dz / steps, !vr)
      velocity = Math.max(-18, velocity - (20 * dt) / steps)
      const y = pos.y + (velocity * dt) / steps
      const top = obstacle(pos.x, y, pos.z)
      grounded = top !== -Infinity && velocity < 0
      if (top === -Infinity) pos.y = y
      else {
        if (grounded) pos.y = top
        velocity = 0
      }
    }
  }
  return { blocked: () => obstacle(pos.x, pos.y, pos.z) !== -Infinity, overrides, pos, place, reset, land, move, walk }
}
