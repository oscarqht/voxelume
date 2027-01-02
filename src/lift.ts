import { radius, type Position } from './movement.ts'

type Drive = {
  ids: Uint16Array
  w: number
  layer: number
  nodes: number[]
  outputs: number[]
  controls: number[]
  doors: Set<number>
  name(i: number): string
  direction(i: number): number
  near(i: number): number[]
  state(i: number): string
  on(i: number, k?: string): boolean
  set(i: number, k: string, v: boolean): void
  id(s: string): number
  xyz(i: number): string
  fail(s: string): never
}

// Voxelume's bounded two-way flying-machine model. Find the two glued halves
// in the actual grid; no recipe IDs, floor metadata, or destination commands.
export function liftDrive(d: Drive) {
  const {
    ids,
    w,
    layer,
    nodes,
    outputs,
    doors,
    controls,
    name,
    direction,
    near,
    on,
    set,
    id,
    xyz,
    fail,
  } = d
  if (doors.size < 2) return
  const level = (i: number) => Math.floor(i / layer)
  const up = outputs.find(
    (i) =>
      name(i) === 'sticky_piston' &&
      direction(i) === layer &&
      name(i + layer) === 'slime_block' &&
      near(i).some(
        (j) =>
          name(j) === 'honey_block' &&
          name(j + layer) === 'sticky_piston' &&
          direction(j + layer) === -layer,
      ),
  )
  if (up === undefined) return
  const down = near(up)
    .map((j) => j + layer)
    .find(
      (j) => name(j) === 'sticky_piston' && direction(j) === -layer && name(j - layer) === 'honey_block',
    )!
  const sensor = (i: number) => near(i).find((j) => name(j) === 'observer' && j - direction(j) === i)
  const a = sensor(up),
    b = sensor(down)
  if (a === undefined || b === undefined || direction(a) !== direction(b)) return
  const front = -direction(a)
  if (front !== w) return
  const base = level(up) + 2
  const gate = up + 2 * layer + 3 * front
  if (level(gate) !== base || gate % w < 3 || level(gate + 4 * front) !== base) return
  const stops = [...doors]
    .filter((i) => i % layer === gate % layer)
    .sort((i, j) => i - j)
    .map((i) => {
      const y = level(i),
        offset = (y - base) * layer
      const button = controls.find(
        (j) =>
          name(j).endsWith('_button') && level(j) === y + 1 && j % layer === (gate - 3 + front) % layer,
      )
      return { y, gate: i, button, up: a - front + offset, down: b - front + offset }
    })
  if (stops.length < 2 || !stops.some((s) => s.y === base)) return
  const lower = new Set([down - layer])
  for (const i of lower) {
    if (lower.size > 12) fail(`Lift exceeds the 12-block payload at ${xyz(i)}`)
    if (name(i) !== 'honey_block') continue
    for (const j of near(i)) {
      if (j === down || j === b || !ids[j] || /glazed_terracotta|^slime_block$|^obsidian$/.test(name(j))) continue
      lower.add(j)
    }
  }
  if (!lower.has(up) || !lower.has(a)) return
  const upper = new Set([up + layer])
  for (const i of upper) {
    if (upper.size > 12) fail(`Lift exceeds the 12-block payload at ${xyz(i)}`)
    if (name(i) !== 'slime_block') continue
    for (const j of near(i)) {
      if (!ids[j] || lower.has(j) || /glazed_terracotta|^honey_block$|^repeater$/.test(name(j))) continue
      if (j !== down && j !== b && nodes.includes(j) && name(j) !== 'redstone_block')
        fail(`Lift stuck to ${name(j)} at ${xyz(j)}`)
      if (
        /^(?:obsidian|bedrock|barrier|furnace|chest|hopper|barrel|water|lava|piston_head)$|_door$/.test(
          name(j),
        )
      )
        fail(`Lift stuck to ${name(j)} at ${xyz(j)}`)
      upper.add(j)
    }
  }
  const deck = gate - front - layer
  if (
    !upper.has(down) ||
    !upper.has(b) ||
    !upper.has(deck) ||
    ![...upper].some((i) => name(i) === 'redstone_block')
  )
    fail('Lift missing attached deck, return motor or docking contact')
  const originalNodes = nodes.slice(),
    originalOutputs = outputs.slice()
  const moving = new Set([...lower, ...upper].filter((i) => nodes.includes(i)))
  const ports = new Map<number, number>()
  let lo = 0,
    hi = 0,
    travel = 0,
    phase = 0,
    waiting = 0,
    busy = false
  const index = (i: number) => i + (lower.has(i) ? lo : hi)
  const height = () => base + hi / layer
  const x = (gate % w) + 0.5,
    z = Math.floor((gate % layer) / w) - 0.5
  const aboard = (p?: Position) =>
    !!p && Math.abs(p.x - x) < 0.5 && Math.abs(p.z - z) < 0.5 && Math.abs(p.y - height()) < 0.01
  const threshold = (p?: Position) =>
    !!p &&
    Math.abs(p.x - x) < 0.8 &&
    p.z > z + 0.5 - radius &&
    p.z < z + 0.5 + 3 / 16 + radius &&
    Math.abs(p.y - height()) < 1.8
  function refresh() {
    for (const i of moving) {
      nodes[originalNodes.indexOf(i)] = index(i)
      const k = originalOutputs.indexOf(i)
      if (k >= 0) outputs[k] = index(i)
    }
  }
  function reset() {
    lo = hi = travel = phase = waiting = 0
    busy = false
    ports.clear()
    refresh()
  }
  function shift(group: Set<number>, rider?: Position) {
    const delta = travel * layer,
      cells = [...group].map(index),
      values = cells.map((i) => ids[i])
    for (const i of cells) {
      const j = i + delta
      if (j < 0 || j >= ids.length || (ids[j] && !cells.includes(j)))
        fail(`Lift blocked by ${name(j)} at ${xyz(j)}`)
    }
    const carrying = group === upper && aboard(rider)
    if (carrying && travel > 0 && ids[index(deck) + 3 * layer])
      fail(`Lift headroom blocked at ${xyz(index(deck) + 3 * layer)}`)
    for (const i of cells) ids[i] = 0
    cells.forEach((i, k) => {
      ids[i + delta] = values[k]
    })
    if (group === upper) hi += delta
    else lo += delta
    // Only displace a supported body, by the same single cell as its support.
    if (carrying && rider) rider.y += delta / layer
    refresh()
  }
  function piston(i: number, extend: boolean) {
    const j = index(i),
      head = j + direction(j)
    if (extend ? !!ids[head] : name(head) !== 'piston_head') fail(`Lift piston jam at ${xyz(head)}`)
    ids[head] = extend ? id(`piston_head[facing=${i === up ? 'up' : 'down'},short=false,type=sticky]`) : 0
    set(j, 'extended', extend)
    set(index(i === up ? a! : b!), 'powered', extend)
  }
  // A station relay remembers a directional pulse until the moving observer
  // reaches that landing. The first unpowered pair is the stopping point.
  function step(rider?: Position) {
    if (!busy) return false
    for (const s of stops)
      for (const [port, sign] of [
        [s.up, 1],
        [s.down, -1],
      ]) {
        const dot = name(port) === 'redstone_wire' && /power=[1-9]/.test(d.state(port))
        if (!dot && (name(port) !== 'repeater' || direction(port) !== -front || !on(port))) continue
        if (ports.has(s.y) && ports.get(s.y) !== sign) fail(`Lift conflicting signals at Y${s.y}`)
        ports.set(s.y, sign)
      }
    const dock = stops.find((s) => s.y === height())
    if (!phase && dock) {
      const command = ports.get(dock.y)
      if (!command) {
        travel = 0
        return false
      }
      if (travel && travel !== command) fail(`Lift conflicting route at Y${dock.y}`)
      if (!travel && ++waiting <= 2) return true
      travel = command
    }
    if (!travel) return false
    if ([...doors].some((i) => on(i, 'open') || on(i + layer, 'open')))
      fail('Lift interlock: door open during travel')
    if (threshold(rider)) fail('Lift doorway occupied; clear the threshold')
    if (!phase && (height() + travel < stops[0].y || height() + travel > stops.at(-1)!.y))
      fail('Lift overrun: check stop signals')
    const rising = travel > 0,
      push = rising ? up! : down!,
      pull = rising ? down! : up!
    if (!phase) {
      shift(rising ? upper : lower, rider)
      piston(push, true)
    } else if (phase === 1) {
      piston(push, false)
      piston(pull, true)
    } else {
      piston(pull, false)
      shift(rising ? lower : upper, rider)
    }
    phase = (phase + 1) % 3
    return true
  }
  return {
    stops,
    height,
    aboard,
    threshold,
    reset,
    step,
    spawn: { x, y: base, z: z + 4 },
    motor: (i: number) => i === index(up!) || i === index(down!),
    observer: (i: number) => i === index(a!) || i === index(b!),
    get busy() {
      return busy
    },
    get moving() {
      return !!travel
    },
    start() {
      busy = true
      waiting = 0
      ports.clear()
    },
    finish() {
      busy = false
      ports.clear()
    },
  }
}
