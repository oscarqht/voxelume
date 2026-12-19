import { Int8, Int32 } from 'nbtify'
import type { Schematic } from './schematic.ts'
import { chest, neighbor } from './chests.ts'

export type Stack = { slot: number; id: string; count: number; name?: string }
export type Inventory = { pos: number[]; name?: string; items: Stack[] }
export function capacity(state: string) {
  const name = state.split('[')[0]
  if (name === 'chest' || name === 'barrel') return 27
  return /^(furnace|blast_furnace|smoker)$/.test(name) ? 3 : 0
}

function index(pos: number[], w: number, h: number, d: number) {
  if (!Array.isArray(pos) || pos.length !== 3 ||
    !pos.every((n, i) => Number.isInteger(n) && n >= 0 && n < [w,h,d][i])) return -1
  return (pos[1] * d + pos[2]) * w + pos[0]
}

export function inventories(entries: Inventory[], [w,h,d]: number[], state: (i: number) => string,
  previous: Inventory[] = [], oldState?: (i: number) => string) {
  const result = new Map<number, Inventory>()
  const invalid = Error('Invalid container position, name, item or slot.')
  const validName = (s?: string) => s === undefined || (typeof s === 'string' && s.length <= 128)
  for (const list of [previous, entries]) {
    if (!Array.isArray(list) || list.length > 1200) throw invalid
    const seen = new Set<number>()
    for (const entry of list) {
      const i = index(entry?.pos, w,h,d)
      if (list === previous && oldState?.(i) !== state(i)) continue
      const slots = i < 0 ? 0 : capacity(state(i))
      if (!slots || seen.has(i) || !validName(entry.name) || !Array.isArray(entry.items) || entry.items.length > slots) throw invalid
      seen.add(i)
      const used = new Set<number>()
      const items = entry.items.map(item => {
        if (!item || !Number.isInteger(item.slot) || item.slot < 0 || item.slot >= slots || used.has(item.slot) ||
          !Number.isInteger(item.count) || item.count < 1 || item.count > 64 || !validName(item.name) ||
          typeof item.id !== 'string' || !/^(minecraft:)?[a-z0-9_]{1,96}$/.test(item.id)) throw invalid
        used.add(item.slot)
        return { slot: item.slot, id: 'minecraft:' + item.id.replace(/^minecraft:/, ''), count: item.count, name: item.name }
      })
      result.set(i, { pos: entry.pos, name: entry.name, items })
    }
  }
  if (result.size > 1200) throw invalid
  return result
}

export function entityData(inv?: Inventory) {
  const text = (name: string) => JSON.stringify({ text: name })
  return {
    ...(inv?.name && { CustomName: text(inv.name) }),
    Items: (inv?.items ?? []).map(item => ({
      Slot: new Int8(item.slot), id: item.id, count: new Int32(item.count),
      ...(item.name && { components: { 'minecraft:custom_name': text(item.name) } }),
    })),
  }
}

function label(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  try {
    const parsed = JSON.parse(value)
    if (typeof parsed === 'string') return parsed
    if (typeof parsed?.text === 'string') return parsed.text
  } catch { /* Legacy plain text */ }
  return value.slice(0, 256)
}

type Tags = Record<string, unknown>
export function readInventories(raw: unknown, grid: Schematic) {
  const result = new Map<number, Inventory>()
  if (!Array.isArray(raw)) return result
  for (const entity of raw) {
    if (!(entity?.Pos instanceof Int32Array) || entity.Pos.length !== 3) continue
    const pos = [...entity.Pos]
    const i = index(pos, grid.width, grid.height, grid.length)
    if (i < 0) continue
    const slots = capacity(grid.palette[grid.ids[i]])
    if (!slots) continue
    const data = entity.Data ?? entity
    const items: Stack[] = []
    if (Array.isArray(data.Items)) for (const item of data.Items.slice(0, slots)) {
      const slot = Number(item?.Slot), count = Number(item?.count ?? item?.Count)
      if (!Number.isInteger(slot) || slot < 0 || slot >= slots || !Number.isInteger(count) || count <= 0 || typeof item.id !== 'string') continue
      const components: Tags = item.components ?? {}
      items.push({ slot, id: item.id.slice(0, 160), count, name: label(components['minecraft:custom_name'] ?? item.tag?.display?.Name) })
    }
    result.set(i, { pos, items, name: label(data.CustomName) })
  }
  return result
}

export function contents(grid: Schematic, i: number) {
  const state = grid.palette[grid.ids[i]]
  if (!state || !capacity(state)) return
  const kind = state.split('[')[0]
  let cells = [i]
  const a = chest(state)
  if (kind === 'chest' && (a.type === 'left' || a.type === 'right')) {
    const j = neighbor(i, grid.width, grid.length, a.dx, a.dz)
    const other = grid.palette[grid.ids[j]]
    if (other?.startsWith('chest[')) {
      const b = chest(other)
      if (b.facing === a.facing && b.type === (a.type === 'left' ? 'right' : 'left'))
        cells = a.type === 'right' ? [i,j] : [j,i]
    }
  }
  const halves = cells.map(cell => grid.inventories?.get(cell))
  const items = halves.flatMap((inv, half) => inv?.items.map(item => ({ ...item, slot: item.slot + 27 * half })) ?? [])
  const title = cells.length === 2 ? 'Large Chest' : kind.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase())
  return { title, name: halves.find(inv => inv?.name)?.name, slots: capacity(state) * cells.length, items }
}
