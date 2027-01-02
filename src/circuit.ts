import { fullness, transport } from './hoppers.ts'
import { capacity } from './inventories.ts'
import { pistonLoad } from './piston-load.ts'
import { liftDrive } from './lift.ts'
import type { Position } from './movement.ts'
import type { Schematic } from './schematic.ts'

export class CircuitError extends Error {}

const control = /^(lever|\w+_button|(?!\w+_weighted)\w+_pressure_plate)$/
const actuator = /^(sticky_piston|piston|redstone_lamp)$/
const diode = /^(comparator|repeater)$/
const component =
  /^(lever|\w+_button|(?!\w+_weighted)\w+_pressure_plate|redstone_wire|repeater|comparator|redstone_torch|redstone_wall_torch|observer|redstone_block|sticky_piston|piston|redstone_lamp)$/
const bulb = /^(?:waxed_)?(?:(?:exposed|weathered|oxidized)_)?copper_bulb$/
const part = (b: string) => component.test(b) || bulb.test(b)
const torch = /^redstone_(wall_)?torch$/
const door = /_door$/
const field = (s: string, k: string) => s.match(new RegExp(`\\b${k}=([^,\\]]+)`))?.[1]
export function circuit(grid: Pick<Schematic, 'ids' | 'palette' | 'width' | 'length' | 'inventories'>) {
  const { ids, palette, width: w, length: d } = grid,
    layer = w * d
  if (!palette.some((s) => part(s.split('[')[0]))) return
  const state = (i: number) => palette[ids[i]] ?? 'air'
  const name = (i: number) => state(i).split('[')[0]
  const nodes: number[] = []
  const logistics = palette.some(s => /^comparator(\[|$)/.test(s))
  const flags = palette.map(s => part(s.split('[')[0]) || logistics && /^hopper(\[|$)/.test(s))
  const xyz = (j: number) => `(${j % w}, ${Math.floor(j / layer)}, ${Math.floor(j / w) % d})`
  for (let i = 0; i < ids.length; i++)
    if (flags[ids[i]]) {
      if (nodes.length >= 512) throw new CircuitError('Preview supports at most 512 circuit components.')
      nodes.push(i)
    }
  if (!nodes.length) return
  const controls = nodes.filter((i) => control.test(name(i))).sort((a, b) => b - a)
  const outputs = nodes.filter((i) => actuator.test(name(i)))
  const delta: Record<string, number> = {
    east: 1,
    west: -1,
    north: -w,
    south: w,
    up: layer,
    down: -layer,
  }
  const direction = (i: number) => delta[field(state(i), 'facing') ?? 'north']
  const valid = (a: number, b: number) =>
    b >= 0 &&
    b < ids.length &&
    Math.abs((a % w) - (b % w)) +
      Math.abs((Math.floor(a / w) % d) - (Math.floor(b / w) % d)) +
      Math.abs(Math.floor(a / layer) - Math.floor(b / layer)) ===
      1
  const near = (i: number) =>
    Object.values(delta)
      .map((n) => i + n)
      .filter((j) => valid(i, j))
  const on = (i: number, k = 'powered') => field(state(i), k) === 'true'
  const support = (i: number) =>
    field(state(i), 'face') === 'ceiling'
      ? i + layer
      : field(state(i), 'face') === 'wall' || name(i) === 'redstone_wall_torch'
        ? i - direction(i)
        : i - layer
  // Only take ownership of doors adjacent to a signal source. Other hinges remain manual.
  const doors = new Set<number>()
  for (const i of nodes) {
    if (actuator.test(name(i))) continue
    for (const j of near(i)) if (door.test(name(j)))
      doors.add(field(state(j), 'half') === 'upper' ? j - layer : j)
  }
  outputs.push(...doors)
  const id = (s: string) => {
    let n = palette.indexOf(s)
    if (n < 0) {
      if (palette.length >= 65536) throw new CircuitError('Circuit palette full.')
      n = palette.push(s) - 1
    }
    return n
  }
  function set(i: number, k: string, v: boolean | number) {
    const s = state(i),
      pair = `${k}=${v}`
    if (field(s, k) === String(v) || (v === false && field(s, k) === undefined)) return
    ids[i] = id(
      field(s, k) !== undefined
        ? s.replace(new RegExp(`\\b${k}=[^,\\]]+`), pair)
        : s.endsWith(']')
          ? s.slice(0, -1) + ',' + pair + ']'
          : `${s}[${pair}]`,
    )
  }
  const lift = liftDrive({ids,w,layer,nodes,outputs,controls,doors,name,state,direction,near,on,set,id,xyz,
    fail(message) { throw new CircuitError(message) }})
  const cargo = transport(nodes.filter(i => name(i) === 'hopper'), grid.inventories, w, layer, name, direction, valid, set)
  // Find the intake switch from its powered support, independent of control order.
  const intake = cargo?.feeds.length === 1 ? cargo.feeds[0]-layer : undefined
  const intakeControl = intake === undefined ? undefined : controls.find(i =>
    name(i)==='lever' && (valid(i,intake) || valid(support(i),intake)))
  const original = ids.slice(), originalNodes = nodes.slice(), originalOutputs = outputs.slice()
  const delays = new Map<number, number>()
  const release = new Map<number, number>()
  function press(i: number) {
    if (!controls.includes(i)) throw new CircuitError('Unknown control')
    if (lift?.stops.some(s => s.button === i)) {
      if (lift.busy) return
      lift.start()
    }
    if (name(i) === 'lever') set(i, 'powered', !on(i))
    else {
      set(i, 'powered', true)
      release.set(i, 10)
    }
  }
  function move(i: number, extend: boolean) {
    const step = direction(i),
      head = i + step,
      target = head + step
    const piston = `Piston at ${xyz(i)} facing ${field(state(i), 'facing') ?? 'north'}`
    if (!valid(i, head)) throw new CircuitError(`${piston} faces outside the build. Leave room for the head.`)
    const movable = (j: number) => !!ids[j] && (
      (name(j) === 'piston' || name(j) === 'sticky_piston') ? !on(j, 'extended') && !lift?.motor(j) :
      !part(name(j)) && !door.test(name(j)) && !/chest|barrel|furnace|hopper|obsidian|barrier|piston_head|water|lava|bedrock/.test(name(j)))
    const shift = (first: number, offset: number) => {
      const load = pistonLoad(first, offset, i, head, name, near, movable, xyz,
        reason => { throw new CircuitError(`${piston} ${reason}`) })
      const blocks = load.map(j => ids[j])
      for (const list of [nodes, outputs]) for (const [k,j] of list.entries())
        if (load.includes(j)) list[k] = j + offset
      for (const j of load) ids[j] = 0
      load.forEach((j,k) => { ids[j+offset] = blocks[k] })
    }
    if (extend) {
      if (ids[head]) shift(head, step)
      ids[head] = id(
        `piston_head[facing=${field(state(i), 'facing') ?? 'north'},short=false,type=${name(i) === 'sticky_piston' ? 'sticky' : 'normal'}]`,
      )
    } else {
      if (name(head) !== 'piston_head') throw new CircuitError('Extended piston missing head.')
      if (name(i) === 'sticky_piston' && valid(head, target) && movable(target)) shift(target, -step)
      else ids[head] = 0
    }
    set(i, 'extended', extend)
  }
  const wires = nodes.filter(i => name(i) === 'redstone_wire')
  const bulbs = nodes.filter(i => bulb.test(name(i)))
  const observers = nodes.filter(i => name(i) === 'observer' && !lift?.observer(i))
  const watched = new Map<number, number>()
  const analog = new Map<number, number>()
  const solid = (j: number) => ids[j] && !part(name(j)) && !/glass|slab|stairs|door|fence|piston_head|slime_block|honey_block|hopper|chest/.test(name(j))
  const source = (i: number) => {
    const b = name(i)
    if (b === 'comparator') return analog.get(i) ?? (on(i) ? 15 : 0)
    return b === 'redstone_block' || (torch.test(b) && field(state(i), 'lit') !== 'false') ||
      ((control.test(b) || b === 'observer' || b === 'repeater') && on(i)) ? 15 : 0
  }
  const signal = (i: number) => name(i) === 'redstone_wire' ? Number(field(state(i), 'power') ?? 0) : source(i)
  let switching = false
  function tick(rider?: Position) {
    // Hold the whole pulse train, not just the door, while boarding.
    if (lift?.busy && !lift.moving && lift.threshold(rider)) return true
    const power = new Map<number, number>()
    const give = (i: number, n: number) => {
      if (n > (power.get(i) ?? 0)) power.set(i, n)
    }
    const strong = (i: number, n: number) => {
      give(i, n)
      if (solid(i)) for (const j of near(i)) give(j, n)
    }
    for (const i of nodes) {
      const b = name(i), n = source(i)
      if (!n) continue
      if (diode.test(b) || b === 'observer') {
        const j = i - direction(i)
        if (valid(i, j)) strong(j, n)
      } else {
        if (cargo && torch.test(b) && solid(i+layer)) strong(i+layer, n)
        if (control.test(b) && valid(i, support(i))) strong(support(i), n)
        for (const j of near(i)) if (!torch.test(b) || j !== support(i)) give(j, n)
      }
    }
    // Process highest strength first. Dust can step up a block with headroom,
    // or down past an empty edge, but never through a ceiling or across a row seam.
    for (let n = 15; n > 0; n--) for (const i of wires) if (power.get(i) === n) {
      if (solid(i - layer)) give(i - layer, n)
      for (const j of near(i)) {
        if (Math.abs(j - i) === layer) continue
        if (name(j) === 'redstone_wire') give(j, n - 1)
        else {
          if (!diode.test(name(j))) give(j, n)
          if (solid(j) && !ids[i + layer] && name(j + layer) === 'redstone_wire') give(j + layer, n - 1)
          if (!ids[j] && name(j - layer) === 'redstone_wire') give(j - layer, n - 1)
        }
      }
    }
    const read = (i: number, j: number) => {
      if (!valid(i, j)) return 0
      const b = name(j)
      if (diode.test(b) || b === 'observer') return j - direction(j) === i ? source(j) : 0
      if (b === 'redstone_wire' || solid(j)) return power.get(j) ?? 0
      return source(j)
    }
    const transferred = cargo?.step(power)
    // Resolve all rising edges before reading comparators, regardless of scan direction.
    for (const i of bulbs) {
      const powered = power.has(i)
      if (powered && !on(i)) set(i, 'lit', !on(i, 'lit'))
      set(i, 'powered', powered)
    }
    const changes: Array<() => void> = []
    for (const i of nodes) {
      const b = name(i), p = power.has(i)
      if (b === 'redstone_wire') set(i, 'power', power.get(i) ?? 0)
      if (diode.test(b) || torch.test(b)) {
        const j = i + direction(i), side = Math.abs(direction(i)) === 1 ? w : 1
        const sides = [i - side, i + side]
        const key = torch.test(b) ? 'lit' : 'powered'
        let value = read(i, j)
        if (torch.test(b)) value = power.has(support(i)) ? 0 : 15
        if (b === 'comparator') {
          if (valid(i, j) && capacity(name(j))) value = fullness(cargo?.stock.get(j) ?? grid.inventories?.get(j), capacity(name(j)))
          if (valid(i, j) && bulb.test(name(j))) value = on(j, 'lit') ? 15 : 0
          const lateral = Math.max(...sides.map(k => read(i, k)))
          value = field(state(i), 'mode') === 'subtract' ? Math.max(0, value - lateral) : value >= lateral ? value : 0
        } else if (b === 'repeater') {
          const locked = sides.some(k => diode.test(name(k)) && read(i, k) > 0)
          set(i, 'locked', locked)
          // A scheduled rising edge survives a short input. The falling edge
          // then takes another full delay. A side lock cancels pending changes.
          // A physically removed contact (e.g. a moving dock) is not a
          // falling signal on a connected line: discard its pending edge.
          const rising = delays.has(i) && !on(i) && !!ids[j]
          value = locked ? source(i) : (value || rising) ? 15 : 0
        }
        if (value === source(i)) delays.delete(i)
        else {
          const remaining = (delays.get(i) ?? Number(field(state(i), 'delay') ?? 1)) - 1
          if (remaining > 0) delays.set(i, remaining)
          else {
            delays.delete(i)
            changes.push(() => {
              if (b === 'comparator') analog.set(i, value)
              set(i, key, value > 0)
            })
          }
        }
      }
      if (b === 'redstone_lamp') set(i, 'lit', p)
      if ((b === 'piston' || b === 'sticky_piston') && !lift?.motor(i) && p !== on(i, 'extended')) changes.push(() => { if (name(i) === b) move(i, p) })
    }
    for (const i of doors) {
      const powered = power.has(i) || power.has(i + layer)
      for (const j of [i, i + layer]) if (door.test(name(j))) {
        set(j, 'open', powered)
        set(j, 'powered', powered)
      }
    }
    changes.forEach(fn => fn())
    let pulse = false
    for (const i of observers) {
      const j = i + direction(i)
      const changed = valid(i, j) && ids[j] !== watched.get(i)
      watched.set(i, ids[j])
      if (on(i) || changed) {
        set(i, 'powered', changed && !on(i))
        pulse = true
      }
    }
    const pressed = release.size
    for (const [i, t] of release)
      if (t === 1) {
        set(i, 'powered', false)
        release.delete(i)
      } else release.set(i, t - 1)
    const moved = lift?.step(rider)
    switching = !!(moved || pulse || changes.length || pressed || delays.size)
    const pending = switching || !!transferred
    if (!pending) lift?.finish()
    return pending
  }
  function reset() {
    switching = false
    ids.set(original)
    nodes.splice(0, nodes.length, ...originalNodes)
    outputs.splice(0, outputs.length, ...originalOutputs)
    lift?.reset()
    release.clear()
    delays.clear()
    analog.clear()
    cargo?.reset()
    for (const i of nodes) if (name(i) === 'comparator' && on(i)) {
      const j = i + direction(i)
      if (valid(i,j) && capacity(name(j))) analog.set(i, fullness(cargo?.stock.get(j) ?? grid.inventories?.get(j), capacity(name(j))))
    }
    for (const i of observers) watched.set(i, ids[i + direction(i)])
  }
  reset()
  function validate(structureOnly = false) {
    if (controls.length > 16) throw new CircuitError('At most 16 independent controls can be validated.')
    if ((!outputs.length && !(structureOnly && cargo)) || !controls.length) throw new CircuitError('Circuit needs a control and a door, piston or lamp.')
    for (const i of nodes) {
      if (
        control.test(name(i)) ||
        diode.test(name(i)) ||
        /^(redstone_wire|redstone_(wall_)?torch)$/.test(name(i))
      ) {
        const j = support(i)
        if (!valid(i, j) || !ids[j] || /wire|button|torch|repeater|stairs|slab/.test(name(j)))
          throw new CircuitError('Unsupported circuit placement: ' + name(i) + ' at ' + xyz(i))
      }
      if (control.test(name(i)) && !near(i).some((j) => !ids[j] && (!ids[j + layer] || !ids[j - layer])))
        throw new CircuitError('Inaccessible control: leave two blocks of clearance.')
      if (on(i, 'extended') && name(i + direction(i)) !== 'piston_head')
        throw new CircuitError('Missing piston head.')
    }
    for (const i of doors) if (name(i) !== name(i + layer) || !door.test(name(i)))
      throw new CircuitError(`Missing door half at ${xyz(i)}`)
    if (structureOnly) return // The scenario runner drives interdependent inputs and memory.
    // Opposed, initially extended sticky banks form a two-wide deck.
    const deck = outputs.filter(
      (i) =>
        (i % w) + 5 < w &&
        name(i) === 'sticky_piston' &&
        on(i, 'extended') &&
        direction(i) === 1 &&
        name(i + 5) === 'sticky_piston' &&
        direction(i + 5) === -1 &&
        on(i + 5, 'extended'),
    )
    for (const i of deck)
      for (const j of [i + 2, i + 3]) {
        if (!ids[j] || ids[j + layer] || ids[j + 2 * layer])
          throw new CircuitError('Blocked deck: leave the payload and two clear blocks above each lane.')
      }
    const reached = new Set<number>()
    const settle = () => {
      for (let t = 0; t < 40; t++) if (!tick()) return
      throw new CircuitError('Unstable timing or feedback loop.')
    }
    settle()
    const active = (i: number) => /extended=true|lit=true|open=true/.test(state(i))
    const baseline = outputs.map(active)
    const travel = outputs
      .filter((i) => name(i) === 'sticky_piston' && on(i, 'extended'))
      .map((i) => i + 2 * direction(i))
    const before = travel.map((i) => ids[i])
    for (const input of controls) {
      reset()
      settle()
      press(input)
      let changed = false
      for (let t = 0; t < 30; t++) {
        const pending = tick()
        if (deck.some((i) => on(i, 'extended') !== on(i + 5, 'extended')))
          throw new CircuitError('Incompatible timing for opposed pistons.')
        if (deck.some((i) => !on(i, 'extended') && (ids[i + 2] || ids[i + 3])))
          throw new CircuitError('Piston failed to clear the deck.')
        outputs.forEach((i, k) => {
          if (active(i) !== baseline[k]) {
            changed = true
            reached.add(i)
          }
        })
        if (!pending) break
      }
      if (
        travel.some(
          (j, k) =>
            before[k] &&
            !ids[j] &&
            ids[j + layer] &&
            ids[j - layer] &&
            ids[j + w] &&
            ids[j - w] &&
            ids[j + 1] &&
            ids[j - 1],
        )
      )
        throw new CircuitError('Inaccessible piston opening.')
      if (!changed) throw new CircuitError(`Disconnected control or insufficient signal strength at ${xyz(input)}. ` +
        `Outputs: ${outputs.slice(0, 4).map(i => xyz(i) + state(i)).join('; ')}. Dust: ${wires.slice(-5).map(i => xyz(i) + '=' + signal(i)).join(' ')}`)
      if (outputs.some((i, k) => active(i) !== baseline[k])) {
        press(input)
        settle()
      }
      if (travel.some((j, k) => before[k] !== ids[j]))
        throw new CircuitError('Piston failed to return its payload.')
      if (outputs.some((i, k) => active(i) !== baseline[k]))
        throw new CircuitError('Circuit failed to reset; check timing.')
    }
    if (reached.size !== outputs.length) throw new CircuitError('Disconnected output at ' + xyz(outputs.find(i => !reached.has(i))!))
    reset()
  }
  function plateAt({ x, y, z }: { x: number; y: number; z: number }) {
    if (x < 0 || x >= w || z < 0 || z >= d || y % 1 > .15) return
    const i = Math.floor(x) + w * Math.floor(z) + layer * Math.floor(y)
    return controls.includes(i) && name(i).endsWith('_pressure_plate') ? i : undefined
  }
  return { cargo, intakeControl, get switching() { return switching }, lift, controls, outputs, plateAt, nodes, doors, press, tick, reset, validate, name, state, signal, xyz, direction, on }
}
