import type { CircuitTrace } from './circuit-check.ts'
import { CircuitError, type circuit } from './circuit.ts'
import { player, type World } from './movement.ts'

type Network = NonNullable<ReturnType<typeof circuit>>
export function checkLift(world: World, c: Network, count: number, trace?: CircuitTrace) {
  const fail = (reason: string): never => {
    throw new CircuitError(`Elevator: ${reason}`)
  }
  const lift = c.lift
  if (!lift)
    return fail('Missing opposed sticky-piston drive, attached deck, observers or wired floor doors')
  const { stops, spawn, height, aboard } = lift
  if (count < 2 || count > 6 || stops.length !== count)
    fail(`Expected ${count} floors, found ${stops.length} (supported: 2–6)`)
  const layer = world.width * world.length
  c.validate(true)
  const brakes = c.outputs.filter(i => c.name(i) === 'piston')
  const expectedBrakes = count === 3 ? [stops[1].gate + layer - 2 * world.width - 2, stops[1].gate - 4 * layer - 4 * world.width - 2] : []
  for (const i of expectedBrakes) {
    if (!brakes.includes(i) || c.direction(i) !== 1)
      fail(`Expected east-facing F2 brake at ${c.xyz(i)}, found ${c.state(i)}`)
  }
  if (brakes.length !== expectedBrakes.length) fail('Unverified extra brake piston')
  if (c.controls.length !== count || c.doors.size !== count || c.outputs.length !== count + 2 + brakes.length)
    fail('Unverified extra or missing controls, gates or actuators')
  for (const [n, s] of stops.entries()) {
    if (s.button === undefined || (n && s.y - stops[n - 1].y < 3))
      fail(`Check F${n + 1} clearance and call button at ${c.xyz(s.gate)}`)
    if (!c.state(s.gate).includes('half=lower') || !c.state(s.gate + layer).includes('half=upper'))
      fail(`Unpaired gate F${n + 1}`)
  }
  if (height() !== stops[0].y) fail('Start the deck on F1')
  const body = player({ ...world, spawn })
  const { pos } = body
  const move = (forward = 0) =>
    body.move({ right: 0, forward, lift: 0, jump: false, fast: false }, 0, 1 / 60, false)
  const deck = stops[0].gate - layer - world.width
  const platform = world.ids[deck]
  // Probe closed gates from their own landing. The independent probe never
  // repositions the passenger whose entire trip is exercised below.
  const checked = new Set<number>()
  function checkClosed() {
    for (const s of stops) {
      if (s.y === height() || checked.has(s.y)) continue
      const probe = player({ ...world, spawn: { ...spawn, y: s.y } })
      for (let f = 0; f < 65; f++) {
        probe.move({ right: 0, forward: 1, lift: 0, jump: false, fast: false }, 0, 1 / 60, false)
        if (probe.pos.z < spawn.z - 3.5 || probe.pos.y !== s.y)
          fail(`Unsafe landing at Y${s.y} with door closed`)
      }
      checked.add(s.y)
    }
  }
  function run(to: number, riding: boolean, press = true) {
    const from = height(),
      target = stops[to].y
    const route = `Y${from} → F${to + 1}`
    if (press) c.press(stops[to].button!)
    let departed = false
    for (let t = 0; t < 100; t++) {
      const before = height(),
        feet = pos.y
      const pending = c.tick(pos)
      const y = height(),
        delta = y - before
      departed ||= y !== from
      if (delta && (delta !== Math.sign(target - before) || (!riding && pos.y !== feet)))
        fail(`${route}: invalid displacement at tick ${t}`)
      if (world.ids[deck + (y - stops[0].y) * layer] !== platform) fail(`${route}: lost deck at Y${y}`)
      for (const s of stops) {
        const open = c.on(s.gate, 'open')
        if (
          open !== c.on(s.gate + layer, 'open') ||
          (open && (s.y !== y || delta || lift!.moving || (departed && y !== target)))
        )
          fail(`${route}: unsafe door at ${c.xyz(s.gate)}, tick ${t}`)
      }
      if (riding && (pos.y - feet !== delta || !aboard(pos) || body.blocked()))
        fail(`${route}: passenger collision at Y${y}`)
      for (let frame = 0; frame < 6; frame++) {
        move()
        if (riding ? !aboard(pos) : pos.y !== spawn.y) fail(`${route}: passenger fell at tick ${t}`)
      }
      if (!pending) {
        if (y !== target || !c.on(stops[to].gate, 'open'))
          fail(`${route}: stopped at Y${y}; check direction bus and dock contact`)
        trace?.step(c, press ? [stops[to].button!] : [], [], press, { deck: deck + (y - stops[0].y) * layer, riding })
        return
      }
    }
    fail(`${route}: did not settle in 100 ticks`)
  }
  function walk(enter: boolean) {
    const end = spawn.z - (enter ? 4 : 0)
    for (let f = 0; f < 75 && Math.abs(pos.z - end) > 0.04; f++) {
      move(enter ? 1 : -1)
      if (pos.y !== height() || body.blocked()) fail(`Unsafe landing at Y${height()}`)
    }
    if (Math.abs(pos.z - end) > 0.04 || enter !== aboard(pos))
      fail(`Blocked ${enter ? 'entry' : 'exit'} at Y${height()}`)
  }
  run(0, false, false)
  checkClosed()
  // Dispatch the empty car, then summon it back while the player waits outside.
  run(count - 1, false)
  checkClosed()
  run(0, false)
  const home = world.ids.slice()
  // Continuous round trips, including express in both directions and each intermediate landing.
  const floors = stops.map((_, i) => i)
  const route = [...floors.slice(1).reverse(), 0, ...floors.slice(1), 0]
  for (const target of route) {
    walk(true)
    run(target, true)
    walk(false)
  }
  if (home.some((value, i) => world.ids[i] !== value)) fail('Circuit or payload failed to return to idle')
  return `Elevator · ${count} floors · call & return · ${route.length} Walk rides · door interlocks & reset`
}
