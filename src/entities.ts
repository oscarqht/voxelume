import { stackSizes } from './java-registry.ts'
import { Int8, Int16, Int32 } from 'nbtify'
import { capacity, entityData, type Inventory } from './inventories.ts'
import { writtenBook, type Book } from './books.ts'

export type Settings = {
  pos: number[]
  backColor?: string; backGlowing?: boolean
  outputSignal?: number; lastVibration?: number; lastSlot?: number
  primary?: string; secondary?: string; disc?: string; sherds?: string[]
  cookingTimes?: number[]; cookingTotals?: number[]
  front?: string[]; back?: string[]; color?: string; glowing?: boolean; waxed?: boolean
  patterns?: { pattern: string; color: string }[]
  book?: Book; page?: number
  burnTime?: number; cookTime?: number; cookTimeTotal?: number
  brewTime?: number; fuel?: number; cooldown?: number; disabledSlots?: number[]
  mob?: string; delay?: number
}
const dyes = 'white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black'.split(' ')
const patterns = `base square_bottom_left square_bottom_right square_top_left square_top_right stripe_bottom stripe_top
stripe_left stripe_right stripe_center stripe_middle stripe_downright stripe_downleft small_stripes cross straight_cross
triangle_bottom triangle_top triangles_bottom triangles_top diagonal_left diagonal_up_right diagonal_up_left diagonal_right
circle rhombus half_vertical half_horizontal half_vertical_right half_horizontal_bottom border curly_border gradient gradient_up
bricks globe creeper skull flower mojang piglin flow guster`.split(/\s+/)
const mobs = 'zombie skeleton spider cave_spider blaze silverfish magma_cube slime drowned husk stray bogged breeze pig cow sheep chicken'.split(' ')

export function entityKind(name: string) {
  if (name.endsWith('_bed')) return 'bed'
  if (name.endsWith('_sign')) return name.endsWith('_hanging_sign') ? 'hanging_sign' : 'sign'
  if (name.endsWith('_banner')) return 'banner'
  if (name.endsWith('shulker_box')) return 'shulker_box'
  if (name === 'soul_campfire') return 'campfire'
  if (name === 'bee_nest') return 'beehive'
  if (name === 'spawner') return 'mob_spawner'
  if (name === 'suspicious_sand' || name === 'suspicious_gravel') return 'brushable_block'
  if (/_(wall_)?(head|skull)$/.test(name) && name !== 'piston_head') return 'skull'
  if (capacity(name) || /^(ender_chest|lectern|enchanting_table|campfire|beacon|bell|conduit|beehive|decorated_pot|jukebox|trial_spawner|vault|sculk_sensor|calibrated_sculk_sensor|sculk_shrieker|sculk_catalyst|comparator|end_gateway|end_portal|daylight_detector)$/.test(name)) return name
}

const invalid = () => Error('Invalid block entity settings or position.')
function number(n: number, max = 32767, min = 0) {
  if (!Number.isInteger(n) || n < min || n > max) throw invalid()
  return n
}
function dye(s: string) {
  if (!dyes.includes(s)) throw invalid()
  return s
}
function sign(lines: string[] = [], color = 'black', glowing = false) {
  if (!Array.isArray(lines) || lines.length > 4 || typeof glowing !== 'boolean') throw invalid()
  const messages = Array.from({length:4}, (_, i) => {
    const text = i < lines.length ? lines[i] : ''
    if (typeof text !== 'string' || text.length > 384) throw invalid()
    return JSON.stringify({text})
  })
  return { messages, color: dye(color), has_glowing_text: new Int8(+glowing) }
}

// Never pass arbitrary provider NBT through to Minecraft.
export function tags(kind: string, inv?: Inventory, config?: Settings) {
  const s = config ?? {pos:[]}
  const allow = (...keys: string[]) => {
    if (Object.keys(s).some(k => k !== 'pos' && !keys.includes(k))) throw invalid()
  }
  const data = capacity(kind) ? entityData(inv) : {}
  switch (kind) {
    case 'sign': case 'hanging_sign':
      allow('front','back','color','glowing','waxed','backColor','backGlowing')
      if (s.waxed !== undefined && typeof s.waxed !== 'boolean') throw invalid()
      return { front_text: sign(s.front,s.color,s.glowing), back_text: sign(s.back,s.backColor ?? s.color,s.backGlowing ?? s.glowing), is_waxed: new Int8(s.waxed ? 1 : 0) }
    case 'banner': {
      allow('patterns')
      const layers = s.patterns ?? []
      if (!Array.isArray(layers) || layers.length > 6) throw invalid()
      return { patterns: layers.map(layer => {
        if (!patterns.includes(layer?.pattern)) throw invalid()
        return {pattern:'minecraft:' + layer.pattern, color:dye(layer.color)}
      }) }
    }
    case 'lectern':
      allow('book','page')
      if (!s.book && s.page !== undefined) throw invalid()
      return s.book ? { Book: { id:'minecraft:written_book', count:new Int32(1), components:writtenBook(s.book) },
        Page:new Int32(number(s.page ?? 0,s.book.pages.length-1)) } : {}
    case 'furnace': case 'smoker': case 'blast_furnace': {
      allow('burnTime','cookTime','cookTimeTotal')
      if (!config) return data
      const total = number(s.cookTimeTotal ?? (kind === 'furnace' ? 200 : 100),32767,1)
      return {...data, BurnTime:new Int16(number(s.burnTime ?? 0)), CookTime:new Int16(number(s.cookTime ?? 0,total-1)), CookTimeTotal:new Int16(total)}
    }
    case 'brewing_stand':
      allow('fuel','brewTime')
      return {...data, Fuel:new Int8(number(s.fuel ?? 0,20)), BrewTime:new Int16(number(s.brewTime ?? 0,400))}
    case 'hopper':
      allow('cooldown')
      return {...data, TransferCooldown:new Int32(number(s.cooldown ?? 0))}
    case 'crafter': {
      allow('disabledSlots')
      const disabled = s.disabledSlots ?? []
      if (!Array.isArray(disabled) || disabled.length > 9 || new Set(disabled).size !== disabled.length ||
        inv?.items.some(item => disabled.includes(item.slot))) throw invalid()
      return {...data, disabled_slots:new Int32Array(disabled.map(n => number(n,8)))}
    }
    case 'comparator':
      allow('outputSignal')
      return config ? {OutputSignal:new Int32(number(s.outputSignal!,15))} : {}
    case 'sculk_sensor': case 'calibrated_sculk_sensor':
      allow('lastVibration')
      return config ? {last_vibration_frequency:new Int32(number(s.lastVibration!,15))} : {}
    case 'chiseled_bookshelf':
      allow('lastSlot')
      return config ? {...data,last_interacted_slot:new Int32(number(s.lastSlot!,5,-1))} : data
    case 'campfire': {
      allow('cookingTimes','cookingTotals')
      if (!config) return data
      const ticks = (list?:number[]) => {
        if (!Array.isArray(list) || list.length !== 4) throw invalid()
        return new Int32Array(list.map(t => number(t,2147483647)))
      }
      return {...data,CookingTimes:ticks(s.cookingTimes),CookingTotalTimes:ticks(s.cookingTotals)}
    }
    case 'beacon': {
      allow('primary','secondary')
      const effect = (id:string) => {
        if (!['speed','haste','resistance','jump_boost','strength','regeneration'].includes(id)) throw invalid()
        return 'minecraft:'+id
      }
      return {...(s.primary && {primary_effect:effect(s.primary)}),...(s.secondary && {secondary_effect:effect(s.secondary)})}
    }
    case 'jukebox':
      allow('disc')
      if (!config) return {}
      if (typeof s.disc !== 'string' || !/^music_disc_\w+$/.test(s.disc) || !stackSizes.has(s.disc)) throw invalid()
      return {RecordItem:{id:'minecraft:'+s.disc,count:new Int32(1)}}
    case 'decorated_pot': {
      allow('sherds')
      const item = entityData(inv).Items[0]
      const pot = {...(inv?.name && {CustomName:JSON.stringify({text:inv.name})}),
        ...(item && {item:{id:item.id,count:item.count,...(item.components && {components:item.components})}})}
      if (!config) return pot
      if (!Array.isArray(s.sherds) || s.sherds.length !== 4) throw invalid()
      return {...pot,sherds:s.sherds.map(id => {
        if (!stackSizes.has(id) || (id !== 'brick' && !id.endsWith('_pottery_sherd'))) throw invalid()
        return 'minecraft:'+id
      })}
    }
    case 'mob_spawner': {
      allow('mob','delay')
      const mob = s.mob ?? 'zombie'
      if (!mobs.includes(mob)) throw invalid()
      return {SpawnData:{entity:{id:'minecraft:'+mob}},Delay:new Int16(number(s.delay ?? 20))}
    }
    default:
      if (config) throw invalid()
      return data
  }
}

export function settings(entries: Settings[], previous: Settings[], [w,h,d]: number[], ids: Uint16Array,
  prior: Uint16Array | undefined, names: string[]) {
  const result = new Map<number,Settings>()
  for (const list of [previous, entries]) {
    if (!Array.isArray(list) || list.length > 1200) throw invalid()
    const seen = new Set<number>()
    for (const entry of list) {
      const pos = entry?.pos
      if (!Array.isArray(pos) || pos.length !== 3 || !pos.every((n,i) => Number.isInteger(n) && n >= 0 && n < [w,h,d][i])) throw invalid()
      const [x,y,z] = pos, i = x+w*(z+d*y)
      if (list === previous && prior && names[prior[i]] !== names[ids[i]]) continue
      if (seen.has(i) || !entityKind(names[ids[i]])) throw invalid()
      seen.add(i)
      if (Object.keys(entry).length === 1) result.delete(i)
      else result.set(i,entry)
    }
  }
  if (result.size > 1200 || JSON.stringify([...result.values()]).length > 2_000_000) throw invalid()
  return result
}
