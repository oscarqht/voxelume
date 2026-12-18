import type { Schematic } from './schematic.ts'

export class CircuitError extends Error {}

const control = /^(lever|stone_button|stone_pressure_plate)$/
const actuator = /^(sticky_piston|piston|redstone_lamp)$/
const diode = /^(comparator|repeater)$/
const part =
  /^(lever|stone_button|stone_pressure_plate|redstone_wire|repeater|comparator|redstone_torch|redstone_block|waxed_copper_bulb|sticky_piston|piston|redstone_lamp)$/
const field = (s: string, k: string) => s.match(new RegExp(`\\b${k}=([^,\\]]+)`))?.[1]
export function circuit(grid: Pick<Schematic, 'ids' | 'palette' | 'width' | 'length'>) {
  const { ids, palette, width: w, length: d } = grid,
    layer = w * d
  if (!palette.some((s) => part.test(s.split('[')[0]))) return
  const state = (i: number) => palette[ids[i]] ?? 'air'
  const name = (i: number) => state(i).split('[')[0]
  const nodes: number[] = []
  const flags = palette.map((s) => part.test(s.split('[')[0]))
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
      : field(state(i), 'face') === 'wall'
        ? i - direction(i)
        : i - layer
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
    ids[i] = id(
      field(s, k) !== undefined
        ? s.replace(new RegExp(`\\b${k}=[^,\\]]+`), pair)
        : s.endsWith(']')
          ? s.slice(0, -1) + ',' + pair + ']'
          : `${s}[${pair}]`,
    )
  }
  const original = ids.slice()
  const delays = new Map<number, number>()
  const release = new Map<number, number>()
  function press(i: number) {
    if (!controls.includes(i)) throw new CircuitError('Unknown control')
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
    const xyz = (j: number) => `(${j % w}, ${Math.floor(j / layer)}, ${Math.floor(j / w) % d})`
    const piston = `Piston at ${xyz(i)} facing ${field(state(i), 'facing') ?? 'north'}`
    if (!valid(i, head)) throw new CircuitError(`${piston} faces outside the build. Leave room for the head.`)
    const movable = (j: number) =>
      ids[j] && !part.test(name(j)) && !/obsidian|barrier|piston_head|water|lava|bedrock/.test(name(j))
    if (extend) {
      let j = head
      while (ids[j]) {
        if (!movable(j))
          throw new CircuitError(`${piston} is blocked by ${name(j)} at ${xyz(j)}. Reroute the lane or move the obstruction.`)
        if (Math.abs((j - head) / step) >= 12)
          throw new CircuitError(`${piston} reaches a 13th block (${name(j)} at ${xyz(j)}). Split the load across independent pistons; the push limit is 12.`)
        if (!valid(j, j + step))
          throw new CircuitError(`${piston} is blocked at the build edge after ${name(j)} at ${xyz(j)}. Leave an empty destination inside the build.`)
        j += step
      }
      for (; j !== head; j -= step) ids[j] = ids[j - step]
      ids[head] = id(
        `piston_head[facing=${field(state(i), 'facing') ?? 'north'},short=false,type=${name(i) === 'sticky_piston' ? 'sticky' : 'normal'}]`,
      )
    } else {
      if (name(head) !== 'piston_head') throw new CircuitError('Extended piston missing head.')
      ids[head] = 0
      if (name(i) === 'sticky_piston' && valid(head, target) && movable(target)) {
        ids[head] = ids[target]
        ids[target] = 0
      }
    }
    set(i, 'extended', extend)
  }
  function tick() {
    const power = new Map<number, number>(),
      strong = new Set<number>()
    const give = (i: number, n: number) => {
      if (n > (power.get(i) ?? 0)) power.set(i, n)
    }
    for (const i of nodes) {
      const b = name(i)
      if (control.test(b) && on(i)) strong.add(support(i))
      if (
        (control.test(b) && on(i)) ||
        b === 'redstone_block' ||
        (b === 'redstone_torch' && on(i, 'lit'))
      ) {
        for (const j of near(i)) if (b !== 'redstone_torch' || j !== i - layer) give(j, 15)
      }
      if (diode.test(b) && on(i) && valid(i, i - direction(i))) strong.add(i - direction(i))
    }
    for (const i of strong) {
      give(i, 15)
      if (ids[i] && !part.test(name(i)) && !/glass|slab|stairs/.test(name(i)))
        for (const j of near(i)) give(j, 15)
    }
    const wires = nodes.filter((i) => name(i) === 'redstone_wire')
    for (let n = 15; n > 0; n--)
      for (const i of wires)
        if (power.get(i) === n) {
          for (const j of near(i))
            if (Math.floor(i / layer) === Math.floor(j / layer)) {
              if (name(j) === 'redstone_wire') give(j, n - 1)
              else if (!diode.test(name(j))) give(j, n)
            }
        }
    const changes: Array<() => void> = []
    for (const i of nodes) {
      const b = name(i),
        p = power.has(i)
      if (b === 'redstone_wire') set(i, 'power', power.get(i) ?? 0)
      if (b === 'waxed_copper_bulb') {
        if (p && !on(i)) set(i, 'lit', !on(i, 'lit'))
        set(i, 'powered', p)
      }
      if (diode.test(b) || b === 'redstone_torch') {
        const j = i + direction(i),
          torch = b === 'redstone_torch',
          key = torch ? 'lit' : 'powered'
        const value = torch
          ? !power.has(i - layer)
          : valid(i, j) &&
            (name(j) === 'waxed_copper_bulb'
              ? b === 'comparator' && on(j, 'lit')
              : name(j) === 'redstone_wire'
                ? power.has(j)
                : control.test(name(j))
                  ? on(j)
                  : name(j) === 'redstone_block' || strong.has(j) || power.has(i))
        if (value === on(i, key)) delays.delete(i)
        else {
          const remaining = (delays.get(i) ?? Number(field(state(i), 'delay') ?? 1)) - 1
          if (remaining) delays.set(i, remaining)
          else {
            delays.delete(i)
            changes.push(() => set(i, key, value))
          }
        }
      }
      if (b === 'redstone_lamp') set(i, 'lit', p)
      if ((b === 'piston' || b === 'sticky_piston') && p !== on(i, 'extended'))
        changes.push(() => move(i, p))
    }
    changes.forEach((fn) => fn())
    const pressed = release.size
    for (const [i, t] of release)
      if (t === 1) {
        set(i, 'powered', false)
        release.delete(i)
      } else release.set(i, t - 1)
    return !!(changes.length || pressed || delays.size)
  }
  function reset() {
    ids.set(original)
    release.clear()
    delays.clear()
  }
  function validate() {
    if (controls.length > 16) throw new CircuitError('At most 16 independent controls can be validated.')
    if (!outputs.length || !controls.length) throw new CircuitError('Circuit needs a control and a piston or lamp.')
    for (const i of nodes) {
      if (
        control.test(name(i)) ||
        diode.test(name(i)) ||
        /^(redstone_wire|redstone_torch)$/.test(name(i))
      ) {
        const j = support(i)
        if (!valid(i, j) || !ids[j] || /wire|button|torch|repeater|stairs|slab/.test(name(j)))
          throw new CircuitError('Unsupported circuit placement: ' + name(i))
      }
      if (control.test(name(i)) && !near(i).some((j) => !ids[j] && (!ids[j + layer] || !ids[j - layer])))
        throw new CircuitError('Inaccessible control: leave two blocks of clearance.')
      if (on(i, 'extended') && name(i + direction(i)) !== 'piston_head')
        throw new CircuitError('Missing piston head.')
    }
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
    const baseline = outputs.map(state)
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
          if (state(i) !== baseline[k]) {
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
      if (!changed) throw new CircuitError('Disconnected control or insufficient signal strength.')
      if (outputs.some((i, k) => state(i) !== baseline[k])) {
        press(input)
        settle()
      }
      if (travel.some((j, k) => before[k] !== ids[j]))
        throw new CircuitError('Piston failed to return its payload.')
      if (outputs.some((i, k) => state(i) !== baseline[k]))
        throw new CircuitError('Circuit failed to reset; check timing.')
    }
    if (reached.size !== outputs.length) throw new CircuitError('Disconnected output.')
    reset()
  }
  return { controls, outputs, press, tick, reset, validate, name, state }
}
