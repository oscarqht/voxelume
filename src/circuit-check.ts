import { checkSorter, checkVault } from './automation-check.ts'
import { sorterRequest, vaultRequest } from './automation-design.ts'
import { normalizeBits } from './logic-design.ts'
import { checkSequential } from './logic-check.ts'
import { floors } from './lift-design.ts'
import { checkLift } from './lift-check.ts'
import { circuit, CircuitError } from './circuit.ts'
import { player, type Position, type World } from './movement.ts'
import type { Schematic } from './schematic.ts'

// Compile the user's words, never the model's summary or proposed test results.
export function contract(text: string) {
  const vault = vaultRequest.test(text), sorter = sorterRequest.test(text)
  const elevator = floors(text)
  const xor = /\bXOR\b|exclusive OR|[異异]或|雙控樓梯燈|双控楼梯灯/i.test(text)
  const latch = /\bD[- ]?latch|repeater latch|(?:中[繼继]器|D)\s*[鎖锁]存器/i.test(text)
  const toggle = /\bT[- ]?flip[- ]?flop|T\s*[觸触][發发]器|單掣記憶燈|单键记忆灯|(?:button|按[鈕钮]).{0,30}(?:toggle|切換|切换).{0,15}(?:lamp|light|燈|灯)/i.test(text)
  const extend = /pulse (?:extender|stretcher)|[脈脉][衝冲]延[長长]/i.test(text)
  const counter = normalizeBits(text).match(/(?:(\d+)\s*[- ]?bit\s+)?binary counter|(?:(\d+)\s*位元?)?二[進进]制[計计][數数]器/i)
  const bits = counter ? Number(counter[1] ?? counter[2] ?? 2) || -1 : 0
  const sequential = latch || toggle || extend || !!bits
  const lever = xor || latch || /\blevers?\b|拉[桿杆]/i.test(text)
  const button = toggle || !!bits || /\bbuttons?\b|按[鈕钮鍵键]/i.test(text)
  const plate = /pressure[ _-]?plate|壓力板|压力板|踩踏/i.test(text) ||
    (!elevator && !button && !lever && /auto(?:matic)?[- ]?(?:piston )?door|自[動动](?:活塞)?[門门]/i.test(text))
  const piston = /piston|活塞|(?:hidden|secret|concealed) (?:door|entrance|passage)|隱藏門|暗門|retractable floor|伸縮地板/i.test(text)
  const door = /\bdoors?\b|doorway|(?:secret|concealed|hidden) (?:entrance|passage)|[門门]/i.test(text.replace(/trapdoors?|活板[門门]|[與与或][門门]/gi, ''))
  const passage = door && (piston || plate || lever || button || /automatic|auto[- ]?door|hidden door|自動|自动|暗門|隱藏門|redstone|紅石/i.test(text))
  const lamp = /redstone[ _-]?lamp|紅石燈|红石灯/i.test(text) || ((lever || button || plate || piston) && /lamp|light|燈|灯/i.test(text))
  const joint = !xor && (/\bAND gate|both (?:levers|switches|inputs)|only when both|與門|与门/i.test(text) ||
    /同[時时]/.test(text) && /(?:兩|两|雙|双|2)個?(?:拉[桿杆]|輸入|输入)/.test(text))
  const either = !xor && /\bOR gate|either (?:lever|switch|input)|或門|或门/i.test(text)
  const pulse = extend && text.match(/(\d+(?:\.\d+)?)\s*[- ]?(redstone ticks?|ticks?|seconds?|秒|刻)\s*(?:pulse|[脈脉][衝冲])|(?:width|extend(?:er)?(?: to)?|延[長长](?:器|至)?|持續)\s*(\d+(?:\.\d+)?)\s*[- ]?(redstone ticks?|ticks?|seconds?|秒|刻)/i)
  const width = pulse ? Number(pulse[1] ?? pulse[3]) * (/秒|second/i.test(pulse[2] ?? pulse[4]) ? 10 : 1) : undefined
  const delay = [...(pulse ? text.replace(pulse[0], '') : text).matchAll(/(\d+(?:\.\d+)?)\s*[- ]?(redstone ticks?|ticks?|seconds?|秒|刻)/gi)].at(-1)
  const ticks = delay ? Number(delay[1]) * (/秒|second/i.test(delay[2]) ? 10 : 1) : undefined
  const initial = [...text.matchAll(/(?:initially|starts?|default|初始|預設|默认)\s*(?:is |為|係)?(on|off|lit|unlit|open|closed|開|關|亮|熄)/gi)].at(-1)?.[1]
  const parts = [/comparator|比較器|比较器/i, /observer|偵測器|侦测器|觀察者/i, /repeater|中繼器|中继器/i, /redstone torch|紅石火把|红石火把/i]
    .map((re, i) => re.test(text) ? ['comparator', 'observer', 'repeater', 'redstone_torch'][i] : '').filter(Boolean)
  const required = vault || sorter || !!elevator || sequential || xor || joint || either || plate || lever || button || piston || passage || lamp || !!parts.length || /redstone circuit|紅石電路|红石电路/i.test(text)
  const multiple = xor || latch || joint || either || /(?:two|2|兩|双|雙|多組)\s*(?:inputs?|levers?|buttons?|switches|個?拉桿|個?按鈕|輸入)/i.test(text)
  return { vault, sorter, elevator, required, xor, latch, toggle, extend, bits, sequential, width, plate, lever, button, piston, passage, lamp, joint, either, multiple, parts, ticks,
    delayed: /delay|延時|延遲|延迟/i.test(text), sticky: /sticky|黏性|粘性|hidden|隱藏/i.test(text),
    initial: initial ? /^(on|lit|open|開|亮)$/i.test(initial) : undefined,
    sequence: /lamp.*(?:then|before).*piston|燈.*再.*活塞/i.test(text) ? 1 : /piston.*(?:then|before).*lamp|活塞.*再.*燈/i.test(text) ? -1 : 0 }
}

type Network = NonNullable<ReturnType<typeof circuit>>
type Rules = ReturnType<typeof contract>
const active = (c: Network, i: number) => /lit=true|extended=true|open=true/.test(c.state(i))
const fail = (message: string): never => { throw new CircuitError(message) }

// Optional observation of accepted actions, not a model-supplied test script.
export interface Observation {
  targets?: number[]
  face?: number[]; direction?: number; refill?: { feed: number; items: import('./inventories.ts').Stack[] }
  deck?: number; riding?: boolean
}
export interface CircuitTrace {
  step(c: Network, pressed: number[], trace?: boolean[][], primary?: boolean, observation?: Observation): void
  reset(): void
  lane(input: number, center: number, dx: number, dz: number, initiallyOpen: boolean): void
}

// Use the same world, avatar bounds, gravity and step-up physics as Walk. A lane
// must block a closed traversal and admit a real player twice without teleporting through it.
function crossing(world: World, c: Network, rules: Rules, input: number, gate: number, trace?: CircuitTrace) {
  const w = world.width, d = world.length, layer = w * d
  const piston = c.name(gate).endsWith('piston'), dir = c.direction(gate)
  const center = piston ? gate + dir * 2 : gate
  const alongX = piston ? Math.abs(dir) === w : Math.abs(dir) === 1
  const axis = alongX ? 'x' : 'z'
  const at = (i: number) => ({ x: i % w + .5, y: Math.floor(i / layer), z: Math.floor(i / w) % d + .5 })
  const origin = at(center), pad = c.name(input).endsWith('_pressure_plate')
  const sign = at(input)[axis] > origin[axis] ? -1 : 1
  const spawn = { ...origin, [axis]: origin[axis] - sign * (pad ? 2 : 1) }
  const inside = ({ x, z }: Position) => x >= 0 && x < w && z >= 0 && z < d
  const where = `Passage ${c.xyz(center)} via ${c.xyz(input)}`
  if (!inside(spawn) || !inside({ ...origin, [axis]: origin[axis] + sign })) fail(`${where}: leave a clear approach and landing.`)
  const avatar = player({ ...world, spawn })
  const open = () => piston ? !world.ids[center] && !world.ids[center + layer] : c.on(gate, 'open') && c.on(gate + layer, 'open')
  const advance = () => avatar.move({ right: alongX ? sign : 0, forward: alongX ? 0 : -sign, jump: false, lift: 0, fast: false }, 0, .1, false)
  const distance = () => (avatar.pos[axis] - origin[axis]) * sign
  const settle = () => { for (let t = 0; t < 40; t++) if (!c.tick()) return; fail(`${where}: unstable reset`) }
  const initiallyOpen = open()
  trace?.lane(input, center, alongX ? sign : 0, alongX ? 0 : sign, initiallyOpen)
  if (initiallyOpen && (pad || rules.initial !== true)) fail(`${where}: must start closed`)
  for (let cycle = 1; cycle <= 2; cycle++) {
    if (initiallyOpen) { c.press(input); settle() }
    if (open() || (piston && (!world.ids[center] || !world.ids[center + layer]))) fail(`${where}: missing closed barrier`)
    avatar.reset()
    for (let t = 0; t < 9; t++) advance()
    if (distance() > .85) fail(`${where}: closed collision leaked`)
    avatar.reset()
    if (!pad) c.press(input)
    let triggered = !pad, opened = false
    for (let t = 0; t < 48 && distance() < .9; t++) {
      if (pad && c.plateAt(avatar.pos) === input) { c.press(input); triggered = true }
      c.tick()
      opened ||= triggered && open()
      if (triggered && !opened) continue
      if (opened && !open()) fail(`${where}: closed during traversal at tick ${t}`)
      const before = distance()
      advance()
      if (opened && distance() <= before + .001) fail(`${where}: blocked collision at ${JSON.stringify(avatar.pos)}`)
      if (Math.abs(avatar.pos.y - origin.y) > .51) fail(`${where}: missing floor or unsafe step`)
    }
    if (!opened || distance() < .9) fail(`${where}: cycle ${cycle} ${!triggered ? 'plate unreachable' : !opened ? 'failed to open' : 'blocked collision or headroom'}`)
    if (!initiallyOpen && c.name(input) === 'lever') c.press(input)
    settle()
    if (open() !== initiallyOpen) fail(`${where}: failed to reset after exit`)
  }
}

export function checkCircuit(grid: Pick<Schematic, 'width' | 'length' | 'ids' | 'palette' | 'inventories'>, rules: Rules, requirePiston = false, trace?: CircuitTrace) {
  const world: World = { ...grid, ids: grid.ids.slice(), palette: [...grid.palette], height: grid.ids.length / grid.width / grid.length,
    count: 0, pasteOffset: null, defaultOffset: true, spawn: { x: 0, y: 0, z: 0 } }
  const c = circuit(world)
  if (rules.elevator && !c?.lift) fail(`Missing ${rules.elevator}-floor elevator: require opposed sticky pistons, slime/honey deck, paired observers, wired call buttons and interlocked doors. A door alone cannot carry a passenger.`)
  if (requirePiston && !c?.outputs.some(i => c.name(i).endsWith('piston'))) fail('Repair removed the piston mechanism. Restore functional pistons.')
  if (!c || !c.controls.length || (!c.outputs.length && !rules.sorter)) {
    if (rules.required) fail('Missing functional mechanism: connect the specified input to a working door, piston or lamp.')
    return
  }
  const inputs = c.controls.filter(i => !rules.lever && !rules.plate && !rules.button || rules.lever && c.name(i) === 'lever' ||
    rules.plate && c.name(i).endsWith('_pressure_plate') || rules.button && c.name(i).endsWith('_button'))
  const lamps = c.outputs.filter(i => c.name(i) === 'redstone_lamp')
  const pistons = c.outputs.filter(i => c.name(i).endsWith('piston'))
  if (rules.lever && !inputs.some(i => c.name(i) === 'lever')) fail('Missing lever')
  if (rules.button && !inputs.some(i => c.name(i).endsWith('_button'))) fail('Missing button')
  if (rules.plate && !inputs.some(i => c.name(i).endsWith('_pressure_plate'))) fail('Missing pressure plate')
  if (rules.multiple && inputs.length < 2) fail('Missing independent second input')
  if (rules.lamp && !lamps.length) fail('Missing redstone lamp')
  if (rules.piston && !pistons.some(i => !rules.sticky || c.name(i) === 'sticky_piston')) fail('Missing requested piston mechanism')
  const component = (i: number) => c.name(i).replace('redstone_wall_torch', 'redstone_torch')
  for (const part of rules.parts) if (!c.nodes.some(i => component(i) === part)) fail(`Missing ${part}`)
  if (rules.vault || rules.sorter) {
    const both = rules.vault && rules.sorter
    if (rules.elevator || rules.sequential || rules.xor || rules.joint || rules.either || rules.lamp ||
      rules.plate || rules.button || (!both && rules.multiple) || rules.initial === true ||
      !rules.vault && (rules.ticks !== undefined || rules.delayed || rules.piston || rules.passage))
      fail('The 3×3 door and sorter scenarios require independent lever operation. Cannot certify the additional behavior.')
    if (c.controls.length !== (both ? 2 : 1) || c.controls.some(i => c.name(i)!=='lever'))
      fail('Provide one independent lever per mechanism.')
    if (both && c.intakeControl === undefined) fail('Connect the intake lever directly to the first hopper or its adjacent support.')
    c.validate(true)
    const reports = []
    if (rules.vault) reports.push(checkVault(world,c,rules.ticks,trace))
    if (rules.sorter) reports.push(checkSorter(c,world.width*world.length,trace))
    return reports.join(' · ')
  }
  if (c.lift) {
    if (rules.sequential || rules.xor || rules.joint || rules.either || rules.lamp || rules.plate || rules.lever || rules.ticks !== undefined || rules.delayed || rules.initial !== undefined)
      fail('Additional timing, control or output requirements cannot be certified by the elevator scenario')
    return checkLift(world, c, rules.elevator || c.lift.stops.length, trace)
  }
  c.validate(rules.joint || rules.latch || !!rules.bits)
  if (rules.sequential) return checkSequential(c, rules, trace)
  const truthTable = rules.joint || rules.either || rules.xor
  if (!rules.required) return `Inputs: ${inputs.length} · Outputs: ${c.outputs.length}`
  const targets = [...(rules.lamp ? lamps : []), ...(rules.piston ? pistons : []), ...(rules.passage && !rules.piston ? c.doors : [])]
  if (!targets.length) targets.push(...c.outputs)
  const changedParts = new Set<string>()
  function settle() { for (let t = 0; t < 40; t++) if (!c!.tick()) return; fail('Unstable feedback loop after 40 ticks') }
  settle()
  trace?.step(c, [])
  const initial = c.outputs.map(i => active(c, i))
  const restored = () => c.outputs.every((i, n) => active(c, i) === initial[n])
  if (!rules.passage && rules.initial !== undefined && targets.some(i => active(c, i) !== rules.initial)) fail(`Wrong initial state at ${c.xyz(targets[0])}`)
  const inputStates = inputs.map(i => c.on(i))
  const switches = (desired: boolean[], record = true) => {
    const pressed = inputs.filter((i, n) => c.on(i) !== desired[n])
    pressed.forEach(c.press)
    settle()
    if (record && pressed.length) trace?.step(c, pressed)
  }
  const prepare = (last?: number, record = true) => {
    if (!truthTable) return
    switches(last === undefined ? inputStates : inputs.map(i => rules.joint && i !== last), record)
  }
  if (truthTable) {
    if (inputs.length > 4 || inputs.some(i => c.name(i) !== 'lever')) fail('Truth table requires 2–4 levers')
    for (let mask = 0; mask < 1 << inputs.length; mask++) {
      switches(inputs.map((_, n) => !!(mask & (1 << n))))
      const enabled = inputs.filter(i => c.on(i)).length
      const expected = rules.xor ? enabled % 2 === 1 : rules.joint ? enabled === inputs.length : enabled > 0
      for (const i of targets) if (active(c, i) !== expected) fail(`Truth table ${mask.toString(2)} at ${c.xyz(i)}: expected ${expected}, got ${c.state(i)}`)
    }
    prepare()
    if (!restored()) fail('Logic failed to reset')
  }
  // Also exercise each input as the last switch needed to fire the chain.
  for (const input of inputs) {
    prepare(input)
    const baseline = c.outputs.map(i => active(c, i))
    for (let cycle = 0; cycle < 2; cycle++) {
      const before = c.nodes.map(c.signal), times = new Map<number, number>()
      const samples: boolean[][] = []
      c.press(input)
      for (let t = 0; t < 40; t++) {
        const pending = c.tick()
        if (trace) samples.push(c.outputs.map(i => active(c, i)))
        c.nodes.forEach((i, n) => { if (c.signal(i) !== before[n]) changedParts.add(component(i)) })
        c.outputs.forEach((i, n) => { if (active(c, i) !== baseline[n] && !times.has(i)) times.set(i, t) })
        if (!pending) break
        if (t === 39) fail(`Unstable circuit at ${c.xyz(input)}`)
      }
      trace?.step(c, [input], samples, true, { targets })
      const first = (group: number[]) => Math.min(...group.map(i => times.get(i) ?? Infinity))
      const delay = first(targets)
      if (!Number.isFinite(delay) || (rules.lamp && !Number.isFinite(first(lamps))) || (rules.piston && !Number.isFinite(first(pistons))))
        fail(`Wrong output for ${c.xyz(input)}; expected ${c.xyz(targets[0])} ${c.state(targets[0])} to change`)
      if (rules.ticks !== undefined ? delay !== rules.ticks : rules.delayed && delay === 0)
        fail(`Wrong delay from ${c.xyz(input)} to ${c.xyz(targets[0])}: ${delay} ticks, expected ${rules.ticks ?? 'a delay'}`)
      if (rules.sequence && !(rules.sequence * (first(pistons) - first(lamps)) > 0)) fail(`Wrong output order: lamp ${first(lamps)}, piston ${first(pistons)}`)
      const reset = () => c.outputs.every((i, n) => active(c, i) === baseline[n])
      if (c.name(input) === 'lever' || (!reset() && !rules.passage)) { c.press(input); settle(); trace?.step(c, [input]) }
      if (!reset()) fail(`Failed to reset after cycle ${cycle + 1} at ${c.xyz(input)}`)
    }
  }
  prepare()
  for (const part of rules.parts) if (!changedParts.has(part)) fail(`Inactive ${part}: no signal transition`)
  if (rules.passage) {
    const gates = rules.piston ? pistons.filter(i => !pistons.includes(i - grid.width * grid.length)) : [...c.doors]
    if (!gates.length) fail('Missing functional doorway')
    for (const input of inputs) {
      const gate = gates.find(i => Math.floor(i / (grid.width * grid.length)) === Math.floor(input / (grid.width * grid.length))) ?? gates[0]
      prepare(input, false)
      crossing(world, c, rules, input, gate, trace)
      prepare(undefined, false)
    }
  }
  return `Inputs: ${inputs.length} · Outputs: ${c.outputs.length} · ${truthTable ? 'truth table · 2 cycles' : '2 cycles'}${rules.passage ? ' · passage & reset' : ''}`
}
