import { capacity, type Inventory, type Stack } from './inventories.ts'
import { stackSizes } from './java-registry.ts'

const limit = (s: Stack) => stackSizes.get(s.id.replace(/^minecraft:/, '')) ?? 1
export function fullness(inv: Inventory | undefined, slots: number) {
  if (!inv?.items.length || !slots) return 0
  return Math.min(15, 1 + Math.floor(14 * inv.items.reduce((n,s) => n + s.count / limit(s), 0) / slots))
}

// Inventory identity includes the custom name: a plain stick is not a renamed filler.
function transfer(from: Inventory | undefined, to: Inventory | undefined, slots: number) {
  if (!from || !to || from === to) return false
  for (const item of from.items) {
    const same = to.items.find(s => s.id === item.id && s.name === item.name && !item.book && !s.book && s.count < limit(s))
    if (same) same.count++
    else {
      if (to.items.length >= slots) continue
      let slot = 0
      while (to.items.some(s => s.slot === slot)) slot++
      to.items.push({ ...item, slot, count:1 })
      to.items.sort((a,b) => a.slot-b.slot)
    }
    if (!--item.count) from.items.splice(from.items.indexOf(item),1)
    return true
  }
  return false
}

export function transport(hoppers: number[], source: Map<number, Inventory> | undefined, w: number, layer: number,
  name: (i:number) => string, direction: (i:number) => number, valid: (i:number,j:number) => boolean,
  set: (i:number,k:string,v:boolean) => void) {
  if (!hoppers.length) return
  const stock = new Map<number,Inventory>()
  const boxes = new Set<number>(), feeds = new Set<number>()
  const out = (i:number) => i + direction(i)
  for (const i of hoppers) for (const j of [i+layer,out(i)]) {
    if (!valid(i,j) || !/^(?:chest|trapped_chest|barrel)$/.test(name(j))) continue
    if (j === i+layer) feeds.add(j)
    else boxes.add(j)
  }
  // Drain downstream before receiving. Otherwise an item entering a lower
  // numbered free slot can skip a filter by crossing several cells in one tick.
  const pending = new Set(hoppers), order: number[] = []
  function visit(i: number) {
    if (!pending.delete(i)) return
    visit(i-layer)
    if (valid(i,out(i))) visit(out(i))
    order.push(i)
  }
  hoppers.forEach(visit)
  const cooldown = new Map<number,number>()
  const reset = () => {
    cooldown.clear()
    stock.clear()
    for (const i of [...hoppers,...feeds,...boxes]) {
      const inv = source?.get(i)
      stock.set(i, inv ? { ...inv, items:inv.items.map(s => ({ ...s })).sort((a,b) => a.slot-b.slot) } :
        { pos:[i%w, Math.floor(i/layer), Math.floor((i%layer)/w)], items:[] })
    }
  }
  const count = (i:number) => stock.get(i)?.items.reduce((n,s) => n+s.count,0) ?? 0
  function step(power: Map<number,number>) {
    for (const [i,t] of cooldown) {
      if (t<=1) cooldown.delete(i)
      else cooldown.set(i,t-1)
    }
    // Bottom-up gives filters a chance to pull before the next horizontal push.
    for (const i of order) {
      set(i,'enabled',!power.has(i))
      if (cooldown.has(i) || power.has(i)) continue
      const j = out(i), empty = !count(j)
      const pushed = valid(i,j) && transfer(stock.get(i),stock.get(j),capacity(name(j)))
      if (pushed && empty && name(j)==='hopper') cooldown.set(j,4)
      const pulled = transfer(stock.get(i+layer),stock.get(i),5)
      if (pushed || pulled) cooldown.set(i,4)
    }
    return cooldown.size > 0
  }
  return { stock, busy: () => cooldown.size > 0, feeds:[...feeds], boxes:[...boxes], hoppers, count, step, reset }
}
