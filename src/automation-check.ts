import { circuit, CircuitError } from './circuit.ts'
import { player, type World } from './movement.ts'
import type { CircuitTrace, Observation } from './circuit-check.ts'
import type { Stack } from './inventories.ts'

type Network = NonNullable<ReturnType<typeof circuit>>
function fail(message: string): never { throw new CircuitError(message) }
function settle(c: Network, observe?: (tick: number) => void) {
  for (let t=1; t<=160; t++) {
    const pending = c.tick()
    observe?.(t)
    if (!pending) return
  }
  fail(`Unstable automation or stalled transport at ${c.xyz(c.controls[0])}`)
}

// Derive the face from a bank of three rising threshold pistons, not a plan ID.
export function threshold(c: Network, w: number, d: number) {
  const layer = w*d
  const rise = (i: number) => c.name(i)==='sticky_piston' && c.direction(i)===layer
  const base = c.outputs.find(i => i%w+2<w && rise(i) && rise(i+1) && rise(i+2))
  if (base === undefined) return
  const start = base+2*layer
  const face = Array.from({length:9}, (_,k) => start + k%3 + Math.floor(k/3)*layer)
  const z = Math.floor(start/w)%d, y = Math.floor(start/layer)
  if (z<2 || z+2>=d) return
  return { face, start, spawn:{ x:start%w+1.5, y, z:z+2.5 } }
}

export function checkVault(world: World, c: Network, ticks?: number, trace?: CircuitTrace) {
  const w = world.width, layer = w*world.length
  const gate = threshold(c,w,world.length)
  if (!gate) fail('Missing 3×3 threshold: install three adjacent upward sticky pistons with a clear approach and exit.')
  const { face, start, spawn } = gate
  const where = `3×3 door at ${c.xyz(start)}`
  const input = c.controls.find(i => i !== c.intakeControl) ?? c.controls[0]
  settle(c)
  const intake = c.cargo?.feeds[0]
  const locked = () => {
    if (intake !== undefined && c.on(intake-layer,'enabled')) fail(`${where}: door switch released intake ${c.xyz(intake)}`)
  }
  const finish = c.state(start+3*layer)
  if (/air|piston|redstone|slime|honey|glass|door/.test(finish)) fail(`${where}: provide a solid header matching the hidden face`)
  const sealed = () => {
    for (const i of face) if (c.state(i)!==finish) fail(`${where}: exposed ${c.state(i)} at ${c.xyz(i)}; restore ${finish}`)
  }
  const clear = () => face.every(i => !world.ids[i] && !world.ids[i-w] && !world.ids[i+w])
  function traverse(open: boolean, sign: number) {
    for (const offset of [-1,0,1]) {
      const z = spawn.z-2-sign*2
      const avatar = player({ ...world, spawn:{ x:spawn.x+offset, y:spawn.y, z } })
      for (let t=0; t<14; t++) {
        avatar.move({ right:0, forward:-sign, jump:false, lift:0, fast:false },0,.1,false)
        if (Math.abs(avatar.pos.y-spawn.y)>.01) fail(`${where}: unsafe floor on lane ${offset+2}`)
        if ((avatar.pos.z-z)*sign >= 3.8) break
      }
      const distance = (avatar.pos.z-z)*sign
      if (open ? distance < 3.8 : distance >= 2) fail(`${where}: lane ${offset+2} ${open ? 'blocked' : 'leaked'} at ${JSON.stringify(avatar.pos)}`)
    }
  }
  sealed()
  trace?.step(c, [], [], false, { face })
  const baseline = world.ids.slice()
  for (const sign of [-1,1]) {
    traverse(false,sign)
    c.press(input)
    let opened = 0
    settle(c,t => { locked(); if (clear() && !opened) opened = t })
    if (!clear()) {
      const obstruction = face.flatMap(i => [i,i-w,i+w]).find(i => world.ids[i])!
      fail(`${where}: blocked by ${c.state(obstruction)} at ${c.xyz(obstruction)}. Check double extension and return pulse.`)
    }
    if (ticks !== undefined && opened!==ticks) fail(`${where}: cleared at tick ${opened}, expected ${ticks}`)
    trace?.step(c, [input], [], true, { face, direction: sign })
    traverse(true,sign)
    c.press(input)
    settle(c,locked)
    sealed()
    trace?.step(c, [input], [], false, { face })
    const changed = baseline.findIndex((v,i) => world.ids[i]!==v)
    if (changed>=0) fail(`${where}: failed to reset ${c.state(changed)} at ${c.xyz(changed)}`)
  }
  return '3×3 sealed · 3 lanes walked both ways · 2 resets'
}

export function checkSorter(c: Network, layer: number, trace?: CircuitTrace) {
  const cargo = c.cargo
  if (!cargo || cargo.feeds.length!==1 || cargo.boxes.length<4) fail('Sorter needs one intake, three filtered outputs and a separate overflow chest. Check hopper directions.')
  const { feeds:[feed], boxes, hoppers, stock, count } = cargo
  const input = c.intakeControl ?? c.controls[0]
  const items = (i:number) => stock.get(i)!.items
  const filters = c.nodes.filter(i => c.name(i)==='comparator' && c.name(i+c.direction(i))==='hopper')
  const routes = new Map<string,number>()
  for (const comparator of filters) {
    const filter = comparator+c.direction(comparator), extract = filter-layer
    const target = extract+c.direction(extract)
    const seed = items(filter)[0]
    if (!seed || seed.slot!==0 || items(filter).length!==5 || seed.name || !boxes.includes(target) || c.name(extract)!=='hopper')
      fail(`Invalid filter at ${c.xyz(filter)}: use a target stack, four fillers and an extraction hopper feeding its own chest.`)
    routes.set(seed.id,target)
  }
  const overflow = boxes.filter(i => ![...routes.values()].includes(i))
  if (routes.size<3 || routes.size!==filters.length || overflow.length!==1 || boxes.length!==routes.size+1)
    fail(`Sorter at ${c.xyz(feed)} needs distinct filter items, output chests and one overflow lane.`)
  // Named bins are part of the contract, not evidence that their wiring is correct.
  const labels = new Map([['iron','minecraft:iron_ingot'],['gold','minecraft:gold_ingot'],['diamond','minecraft:diamond']])
  for (const box of boxes) {
    const label = stock.get(box)?.name?.trim().toLowerCase() ?? ''
    const expected = labels.get(label)
    if ((expected && routes.get(expected)!==box) || (label==='overflow' && box!==overflow[0]))
      fail(`Misrouted ${label} chest at ${c.xyz(box)}. Restore its filter and extraction path.`)
  }
  const key = (s:Stack) => JSON.stringify([s.id,s.name,s.book])
  const reserve = new Map(hoppers.map(i => [i,structuredClone(items(i))]))
  const checkReserve = () => {
    for (const [i,original] of reserve) {
      for (let slot=0; slot<5; slot++) {
        const before = original.find(item => item.slot===slot), after = items(i).find(item => item.slot===slot)
        if (before?.count!==after?.count || (before && after && key(before)!==key(after)))
          fail(`Hopper ${c.xyz(i)} slot ${slot}: expected ${JSON.stringify(before ?? null)}, got ${JSON.stringify(after ?? null)}. Check locks, timing and output capacity.`)
      }
    }
    for (const i of filters) if (c.signal(i)!==2) fail(`Comparator ${c.xyz(i)} expected strength 2, got ${c.signal(i)}`)
  }
  const initial = count(feed)
  settle(c)
  const outputs = c.outputs.map(i => c.state(i))
  const independent = () => {
    const changed = c.outputs.find((i,n) => c.state(i)!==outputs[n])
    if (changed!==undefined) fail(`Sorting changed an independent output at ${c.xyz(changed)}`)
  }
  if (c.on(feed-layer,'enabled') || count(feed)!==initial) fail(`Intake ${c.xyz(feed)} must remain locked before activation`)
  checkReserve()
  trace?.step(c, [])
  for (let cycle=0; cycle<2; cycle++) {
    let refill: Observation['refill']
    if (cycle || !initial) {
      const other = ['cobblestone','dirt','sand','gravel'].map(id => 'minecraft:'+id).find(id => !routes.has(id))
      if (!other || routes.size>16) fail('Unsupported sorter test batch')
      const ids = [...routes.keys()].reverse()
      items(feed).push(...[other,...ids,ids[0]].map((id,slot) => ({id,slot,count:1})))
      if (trace) refill = { feed, items: structuredClone(items(feed)) }
    }
    const expected = new Map<number,Map<string,number>>()
    function add(box:number, item:Stack) {
      const counts = expected.get(box)!
      counts.set(key(item),(counts.get(key(item)) ?? 0)+item.count)
    }
    for (const box of boxes) {
      expected.set(box,new Map())
      for (const item of items(box)) add(box,item)
    }
    const seen = new Set<number>(), batch = new Set<string>()
    for (const item of items(feed)) {
      batch.add(key(item))
      add(item.name || item.book ? overflow[0] : routes.get(item.id) ?? overflow[0],item)
    }
    c.press(input)
    settle(c,() => { independent(); for (const i of filters) if (c.signal(i)>=3) seen.add(i) })
    if (count(feed)) fail(`Sorter stalled at ${c.xyz(feed)}: ${count(feed)} items left. Check lever and hopper line.`)
    for (const [box,counts] of expected) {
      for (const item of items(box)) counts.set(key(item),(counts.get(key(item)) ?? 0)-item.count)
      for (const [item,n] of counts) if (n) fail(`Chest ${c.xyz(box)}: ${Math.abs(n)} ${item} ${n>0?'missing':'misrouted'}. Check filter slot 0 and comparator threshold.`)
    }
    checkReserve()
    for (const i of filters) {
      const required = batch.has(key(items(i+c.direction(i))[0]))
      if (seen.has(i)!==required)
        fail(`Batch ${cycle+1} comparator ${c.xyz(i)}: ${required ? 'never reached' : 'unexpectedly reached'} strength 3`)
    }
    trace?.step(c, [input], [], true, { refill })
    c.press(input)
    settle(c,independent)
    trace?.step(c, [input])
    if (c.on(feed-layer,'enabled')) fail(`Intake ${c.xyz(feed)} did not relock`)
    checkReserve()
  }
  return `${routes.size} filters · overflow · 2 mixed batches · stock conserved`
}
