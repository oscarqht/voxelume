import { CircuitError, type circuit } from './circuit.ts'
import type { contract, CircuitTrace } from './circuit-check.ts'

type Network = NonNullable<ReturnType<typeof circuit>>
type Rules = ReturnType<typeof contract>

// Stateful circuits cannot be validated by pressing each input once from reset.
// Observe real transitions through release, not just the peak signal or block names.
export function checkSequential(c: Network, rules: Rules, replay?: CircuitTrace) {
  const { controls, outputs } = c
  const fail = (message: string): never => { throw new CircuitError(message) }
  if (rules.joint || rules.either || rules.xor || rules.passage || rules.sequence || rules.plate ||
      Number(rules.latch) + Number(rules.extend) + Number(rules.toggle) + Number(!!rules.bits) !== 1)
    fail('Cannot certify combined logic, passage or sequencing with this memory/pulse test.')
  const active = (i: number) => c.on(i, 'lit') || c.on(i, 'extended')
  const state = () => outputs.map(active)
  const parts = new Set<string>()
  function run(input?: number) {
    const before = c.nodes.map(c.signal)
    if (input !== undefined) c.press(input)
    const trace: boolean[][] = []
    for (let t = 0; t < 40; t++) {
      const pending = c.tick()
      trace.push(state())
      if (input !== undefined) c.nodes.forEach((i, n) => {
        if (c.signal(i) !== before[n]) parts.add(c.name(i).replace('redstone_wall_torch', 'redstone_torch'))
      })
      if (!pending) {
        replay?.step(c, input === undefined ? [] : [input], trace, input !== undefined)
        return trace
      }
    }
    return fail(`Unstable sequential circuit after 40 ticks at ${c.xyz(input ?? outputs[0])}`)
  }
  const timing = (input: number, delay: number) => {
    if (rules.ticks !== undefined ? delay !== rules.ticks : rules.delayed && delay < 1)
      fail(`Wrong delay at ${c.xyz(input)}: ${delay} ticks, expected ${rules.ticks ?? 'a delay'}`)
  }
  run()
  const initial = state()
  if (controls.some(i => c.on(i))) fail('Start the input controls released and unlocked')
  if (initial.some(v => v !== (rules.initial ?? false))) fail(`Wrong initial state at ${c.xyz(outputs[0])}`)
  const lamps = outputs.every(i => c.name(i) === 'redstone_lamp')
  let report: string
  if (rules.latch) {
    if (!lamps || initial.some(Boolean) || controls.length !== 2 || controls.some(i => c.name(i) !== 'lever'))
      fail('D latch needs two levers (data and lock) and initially unlit lamp outputs')
    // Identify the data input by its unlocked response, not by coordinate order.
    run(controls[0])
    const [data, lock] = state().every(Boolean) ? controls : [controls[1], controls[0]]
    c.reset()
    replay?.reset()
    run()
    for (let cycle = 0; cycle < 2; cycle++) {
      for (const [input, expected, hold] of [
        [data, true, false], [lock, true, true], [data, true, true], [lock, false, false],
        [lock, false, true], [data, false, true], [lock, true, false], [data, false, false],
      ] as const) {
        const trace = run(input)
        const bad = (row: boolean[]) => row.some(v => v !== expected)
        if (bad(state()) || (hold && trace.some(bad)))
          fail(`D latch ${hold ? 'hold' : 'write'} failed via ${c.xyz(input)} at ${c.xyz(outputs[0])}: expected ${Number(expected)}, got ${trace.map(row => Number(row[0])).join('')}`)
        if (!hold && input === data) timing(input, trace.findIndex(row => row[0] === expected))
      }
    }
    report = `D latch · data ${c.xyz(data)} · lock ${c.xyz(lock)} · hold 0/1`
  } else if (rules.extend) {
    const input = controls[0]
    if (controls.length !== 1 || c.name(input) !== 'lever' || initial.some(Boolean) || c.doors.size)
      fail('Pulse extender needs one lever and inactive lamp or piston outputs')
    const payloads = outputs.filter(i => c.name(i) === 'sticky_piston').map(i => {
      const head = i + c.direction(i)
      return { head, block: c.state(head) }
    })
    let width = 0
    for (let edge = 0; edge < 4; edge++) {
      const trace = run(input)
      for (const { head, block } of payloads) if (c.state(head) !== block)
        fail(`Pulse failed to return ${block} at ${c.xyz(head)} after edge ${edge + 1}`)
      outputs.forEach((i, n) => {
        const high = trace.map(row => row[n])
        const start = high.indexOf(true), length = high.filter(Boolean).length
        if (length < 2 || high.at(-1) || high.lastIndexOf(true) - start + 1 !== length ||
            length !== (rules.width ?? (width || length)))
          fail(`Wrong pulse at ${c.xyz(i)}, edge ${edge + 1}: ${length} ticks (${high.map(Number).join('')}), expected one ${rules.width ?? (width || 'extended')}-tick pulse`)
        timing(input, start)
        width = length
      })
    }
    report = `Pulse · ${width} ticks · both edges`
  } else {
    const bits = rules.bits || 1, input = controls[0]
    if (bits > 4 || (rules.bits && bits < 2) || !lamps || outputs.length !== bits || controls.length !== 1 || !c.name(input).endsWith('_button'))
      fail(`Expected one button and ${bits} lamp outputs; supported: T flip-flop or 2–4 bit counter`)
    if (rules.bits && initial.some(Boolean)) fail('Binary counter must start at zero')
    // Discover each lamp's weight when its bit first rises. This also accepts mirrored layouts.
    const byBit: number[] = rules.toggle ? [0] : []
    const modulus = 1 << bits
    for (let step = 1; step <= 2 * modulus; step++) {
      const previous = state(), trace = run(input), current = state()
      const count = (step + Number(initial[0])) % modulus
      if (rules.bits && step < modulus && (step & (step - 1)) === 0) byBit.push(current.indexOf(true))
      const expected = Array<boolean>(bits).fill(false)
      byBit.forEach((index, bit) => { if (count & (1 << bit)) expected[index] = true })
      const bad = current.findIndex((v, n) => v !== expected[n])
      if (bad >= 0 || byBit.includes(-1) || new Set(byBit).size !== byBit.length || c.on(input))
        fail(`Memory after press ${step} at ${c.xyz(input)}: expected ${count}, got lamps ${current.map(Number).join('')} near ${c.xyz(outputs[Math.max(0, bad)])}`)
      timing(input, trace.findIndex(row => row.some((v, n) => v !== previous[n])))
    }
    report = rules.bits ? `${bits}-bit counter · 0–${modulus - 1} · carry & wrap` : 'T flip-flop · held after release'
  }
  for (const part of rules.parts) if (!parts.has(part)) fail(`Inactive ${part}: no signal transition`)
  return `${report} · 2 cycles`
}
