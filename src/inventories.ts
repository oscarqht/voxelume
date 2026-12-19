import { stackSizes } from './java-registry.ts'
import type { Settings } from './entities.ts'
import { writtenBook, type Book } from './books.ts'
import { Int8, Int32 } from 'nbtify'
import type { Schematic } from './schematic.ts'
import { chest, neighbor } from './chests.ts'

export type Stack = { slot: number; book?: Book; id: string; count: number; name?: string }
export type Inventory = { pos: number[]; name?: string; items: Stack[] }
export function capacity(state: string) {
  const name = state.split('[')[0]
  if (/^(chest|trapped_chest|barrel)$/.test(name) || name.endsWith('shulker_box')) return 27
  if (/^(hopper|brewing_stand)$/.test(name)) return 5
  if (/^(dispenser|dropper|crafter)$/.test(name)) return 9
  if (name === 'campfire' || name === 'soul_campfire') return 4
  if (name === 'decorated_pot') return 1
  if (name === 'chiseled_bookshelf') return 6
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
  let bookBudget = 2_000_000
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
        if (state(i).endsWith('shulker_box') && item.id.endsWith('shulker_box')) throw invalid
        const id = item.id.replace(/^minecraft:/, '')
        if (item.count > (stackSizes.get(id) ?? 0) || id === 'air') throw invalid
        if (id === 'written_book' && !item.book || id !== 'written_book' && item.book !== undefined) throw invalid
        if (item.book) {
          writtenBook(item.book)
          bookBudget -= JSON.stringify(item.book).length
          if (bookBudget < 0) throw invalid
        }
        if (state(i) === 'brewing_stand') {
          if (item.slot < 3 && (item.count !== 1 || !/^(glass_bottle|potion|splash_potion|lingering_potion)$/.test(id))) throw invalid
          if (item.slot === 4 && id !== 'blaze_powder') throw invalid
        }
        if (state(i) === 'chiseled_bookshelf' && (!/^(book|enchanted_book|written_book|writable_book|knowledge_book)$/.test(id) || item.count !== 1)) throw invalid
        if (state(i).endsWith('campfire') && item.count !== 1) throw invalid
        used.add(item.slot)
        return { slot: item.slot, id: 'minecraft:' + id, ...(item.book && {book:item.book}), count: item.count, name: item.name }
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
      ...((item.name || item.book) && { components: {
        ...(item.name && { 'minecraft:custom_name': text(item.name) }), ...(item.book && writtenBook(item.book)),
      } }),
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
function readBook(value: any): Book | undefined {
  const book = value?.components?.['minecraft:written_book_content']
  if (!book || !Array.isArray(book.pages) || typeof book.author !== 'string') return
  return {title:label(book.title?.raw ?? book.title) ?? 'Book',author:book.author.slice(0,64),
    pages:book.pages.slice(0,100).map((p:any) => label(p?.raw ?? p)?.slice(0,1024) ?? '')}
}
export function bookText(book: Book) {
  return [book.title + ' — ' + book.author,...book.pages].join('\n\n')
}
export function readInventories(raw: unknown, grid: Schematic, settings?: Settings[]) {
  const result = new Map<number, Inventory>()
  if (!Array.isArray(raw)) return result
  for (const entity of raw) {
    if (!(entity?.Pos instanceof Int32Array) || entity.Pos.length !== 3) continue
    const pos = [...entity.Pos]
    const i = index(pos, grid.width, grid.height, grid.length)
    if (i < 0) continue
    const state = grid.palette[grid.ids[i]]
    const data = entity.Data ?? entity
    let text = ''
    if (state.includes('_sign')) {
      if (settings && Array.isArray(data.front_text?.messages) && Array.isArray(data.back_text?.messages)) settings.push({
        pos, front:data.front_text.messages.map(label), back:data.back_text.messages.map(label),
        backColor:data.back_text.color, backGlowing:!!Number(data.back_text.has_glowing_text),
        color:data.front_text.color, glowing:!!Number(data.front_text.has_glowing_text), waxed:!!Number(data.is_waxed),
      })
      for (const side of [data.front_text,data.back_text]) {
        if (Array.isArray(side?.messages)) text += side.messages.slice(0,4).map(label).join('\n') + '\n'
      }
    } else if (state.includes('_banner') && Array.isArray(data.patterns)) {
      text = data.patterns.slice(0,16).map((layer:any) => typeof layer?.pattern === 'string' && typeof layer?.color === 'string'
        ? layer.color + ' ' + layer.pattern.replace(/^minecraft:/,'') : '').join('\n')
    } else if (state.startsWith('lectern')) {
      const book = readBook(data.Book)
      if (book) {
        text = bookText(book)
        settings?.push({pos,book,page:Number(data.Page)})
      }
    }
    if (settings) {
      const id = (v:unknown) => typeof v === 'string' ? v.replace(/^minecraft:/,'') : ''
      const add = (values:Omit<Settings,'pos'>) => settings.push({pos,...values})
      if (Array.isArray(data.patterns) && data.patterns.length) add({patterns:data.patterns.map((p:any) => ({pattern:id(p?.pattern),color:p?.color}))})
      if (data.BurnTime != null) add({burnTime:Number(data.BurnTime),cookTime:Number(data.CookTime),cookTimeTotal:Number(data.CookTimeTotal)})
      if (data.Fuel != null) add({fuel:Number(data.Fuel),brewTime:Number(data.BrewTime)})
      if (data.TransferCooldown != null) add({cooldown:Number(data.TransferCooldown)})
      if (data.disabled_slots instanceof Int32Array) add({disabledSlots:[...data.disabled_slots]})
      if (data.SpawnData) add({mob:id(data.SpawnData.entity?.id),delay:Number(data.Delay)})
      if (data.OutputSignal != null) add({outputSignal:Number(data.OutputSignal)})
      if (data.last_vibration_frequency != null) add({lastVibration:Number(data.last_vibration_frequency)})
      if (data.last_interacted_slot != null) add({lastSlot:Number(data.last_interacted_slot)})
      if (data.primary_effect || data.secondary_effect) add({primary:id(data.primary_effect) || undefined,secondary:id(data.secondary_effect) || undefined})
      if (data.RecordItem) add({disc:id(data.RecordItem.id)})
      if (Array.isArray(data.sherds)) add({sherds:data.sherds.map(id)})
      if (data.CookingTimes instanceof Int32Array && data.CookingTotalTimes instanceof Int32Array)
        add({cookingTimes:[...data.CookingTimes],cookingTotals:[...data.CookingTotalTimes]})
    }
    const fields = [['BurnTime','Burn'],['CookTime','Cook'],['CookTimeTotal','Total'],['BrewTime','Brew'],
      ['Fuel','Fuel'],['TransferCooldown','Transfer cooldown'],['Delay','Delay']]
    const summary = fields.filter(([key]) => typeof data[key] === 'number' || data[key] instanceof Number)
      .map(([key,label]) => `${label}: ${Number(data[key])}`)
    if (data.disabled_slots instanceof Int32Array && data.disabled_slots.length)
      summary.push('Disabled slots (zero-based): ' + data.disabled_slots.slice(0,9).join(', '))
    if (state === 'spawner' && typeof data.SpawnData?.entity?.id === 'string') summary.unshift(data.SpawnData.entity.id.slice(0,96))
    if (summary.length) text += summary.join(' · ')
    if (text.trim()) (grid.inscriptions ??= new Map()).set(i,text.trim())
    const slots = capacity(state)
    if (!slots) continue
    const items: Stack[] = []
    const contents = state.startsWith('decorated_pot') && data.item ? [{...data.item,Slot:0}] : data.Items
    if (Array.isArray(contents)) for (const item of contents.slice(0, slots)) {
      const slot = Number(item?.Slot), count = Number(item?.count ?? item?.Count)
      if (!Number.isInteger(slot) || slot < 0 || slot >= slots || !Number.isInteger(count) || count <= 0 || typeof item.id !== 'string') continue
      const components: Tags = item.components ?? {}
      const book = readBook(item)
      items.push({ slot, ...(book && {book}), id: item.id.slice(0, 160), count, name: label(components['minecraft:custom_name'] ?? item.tag?.display?.Name) })
    }
    result.set(i, { pos, items, name: label(data.CustomName) })
  }
  return result
}

export function contents(grid: Schematic, i: number) {
  const state = grid.palette[grid.ids[i]]
  if (!state || (!capacity(state) && !grid.inscriptions?.has(i))) return
  const kind = state.split('[')[0]
  let cells = [i]
  const a = chest(state)
  if ((kind === 'chest' || kind === 'trapped_chest') && (a.type === 'left' || a.type === 'right')) {
    const j = neighbor(i, grid.width, grid.length, a.dx, a.dz)
    const other = grid.palette[grid.ids[j]]
    if (other?.startsWith(kind + '[')) {
      const b = chest(other)
      if (b.facing === a.facing && b.type === (a.type === 'left' ? 'right' : 'left'))
        cells = a.type === 'right' ? [i,j] : [j,i]
    }
  }
  const halves = cells.map(cell => grid.inventories?.get(cell))
  const items = halves.flatMap((inv, half) => inv?.items.map(item => ({ ...item, slot: item.slot + 27 * half })) ?? [])
  const title = (cells.length === 2 ? 'Large ' : '') + kind.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase())
  return { title, text: grid.inscriptions?.get(i), name: halves.find(inv => inv?.name)?.name, slots: capacity(state) * cells.length, items }
}
