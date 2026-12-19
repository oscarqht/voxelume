import { Float32, type CompoundTag } from 'nbtify'
import type { Schematic } from './schematic.ts'

export const species = [
  'sheep',
  'cow',
  'skeleton',
  'zombie',
  'warden',
  'pig',
  'chicken',
  'villager',
  'creeper',
  'spider',
  'enderman',
  'iron_golem',
] as const
export interface Creature {
  type: (typeof species)[number]
  x: number
  y: number
  z: number
  yaw: number
  source?: number // Original list index, never a generated entity ID
}
export const limit = 256
export const heights = {
  sheep: 1.3,
  cow: 1.4,
  skeleton: 2,
  zombie: 1.95,
  warden: 2.9,
  pig: 0.95,
  chicken: 0.85,
  villager: 1.95,
  creeper: 1.7,
  spider: 0.85,
  enderman: 2.9,
  iron_golem: 2.7,
}
type Grid = Pick<Schematic, 'width' | 'height' | 'length' | 'ids' | 'palette'>

function inside(c: Creature, g: Grid) {
  return (
    c &&
    species.includes(c.type) &&
    [c.x, c.y, c.z, c.yaw].every(Number.isFinite) &&
    Math.abs(c.yaw) <= 36000 &&
    c.x >= 0 &&
    c.x < g.width &&
    c.z >= 0 &&
    c.z < g.length &&
    c.y >= 0 &&
    c.y <= g.height
  )
}

// Find the nearest supported floor, including indoor floors below a roof.
export function settle(c: Creature, g: Grid) {
  if (!inside(c, g)) throw Error('Invalid creature type, position or facing.')
  const { x, z, type, yaw } = c
  const solid = (y: number) =>
    y >= 0 &&
    y < g.height &&
    !/^(minecraft:)?(air|cave_air|void_air)$/.test(
      g.palette[g.ids[(y * g.length + Math.floor(z)) * g.width + Math.floor(x)]],
    )
  let best = -1
  for (let y = 0; y <= g.height; y++) {
    if (y && !solid(y - 1)) continue
    if (Array.from({ length: Math.ceil(heights[type]) }, (_, i) => solid(y + i)).some(Boolean)) continue
    if (best < 0 || Math.abs(y - c.y) < Math.abs(best - c.y)) best = y
  }
  if (best < 0) throw Error('No clear space for this creature.')
  return { type, x, y: best, z, yaw }
}

export function placements(list: Creature[], grid: Grid) {
  if (!Array.isArray(list) || list.length > limit) throw Error(`Use up to ${limit} creatures.`)
  return list.map((c) => settle(c, grid))
}

export function readCreatures(records: unknown, grid: Grid) {
  const result: Creature[] = []
  if (!Array.isArray(records)) return result
  for (const [source, r] of records.entries()) {
    if (result.length === limit) break
    const id = r?.Id ?? r?.id,
      pos = r?.Pos,
      rot = r?.Data?.Rotation ?? r?.Rotation
    if (
      typeof id !== 'string' ||
      !Array.isArray(pos) ||
      pos.length !== 3 ||
      (rot !== undefined &&
        (!Array.isArray(rot) ||
          rot.length !== 2 ||
          !rot.every((n: unknown) => typeof n === 'number' || n instanceof Number)))
    )
      continue
    const [x, y, z] = pos
    const c = {
      type: id.replace(/^minecraft:/, '') as Creature['type'],
      x,
      y,
      z,
      yaw: Number(rot?.[0] ?? 0),
      source,
    }
    if (inside(c, grid)) result.push(c)
  }
  return result
}

export function entityTag(c: Creature, original: CompoundTag = {}, v3 = true): CompoundTag {
  const data = (v3 ? (original.Data ?? {}) : original) as CompoundTag
  const pitch = Array.isArray(data.Rotation) ? Number(data.Rotation[1]) : 0
  const Rotation = [new Float32(c.yaw), new Float32(Number.isFinite(pitch) ? pitch : 0)]
  return {
    ...original,
    Id: 'minecraft:' + c.type,
    Pos: [c.x, c.y, c.z],
    ...(v3 ? { Data: { ...data, Rotation } } : { Rotation }),
  }
}
