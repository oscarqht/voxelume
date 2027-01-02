import test from 'node:test'
import assert from 'node:assert/strict'
import { circuit, CircuitError } from '../src/circuit.ts'
import { checkCircuit, contract } from '../src/circuit-check.ts'
import { repairCircuit } from '../src/circuit-repair.ts'
import { compileGenerated } from '../src/generation.ts'
import { delayedAnd } from './redstone-logic.mjs'
import { switchboard } from '../src/designs.ts'
import { preset } from '../src/interview.ts'
import { decode } from '../src/schematic.ts'

const make = (text, plan = preset(text), base) => compileGenerated(plan, base, undefined, new AbortController().signal, () => {}, undefined, text)
const cell = (block,x,y,z) => ['fill',block,x,y,z,x,y,z]
const dust = 'redstone_wire[power=0]'
const lever = 'lever[face=floor,powered=false]'
const lamp = 'redstone_lamp[lit=false]'
const board = (...ops) => ({ size: [20,5,6], ops: [['fill','stone',0,0,0,19,0,5], ...ops] })
const load = async plan => circuit(await decode((await make('', plan)).file))

for (const text of ['Automatic door with a pressure plate','Piston door with a lever','Redstone lamp with a lever','Door with a button']) {
  test(`Sponge export → import → repeat functional checks: ${text}`, async () => {
    const { file, report } = await make(text)
    const world = await decode(file), original = world.ids.slice()
    assert.match(report, /2 cycles/)
    if (text.includes('door') || text.includes('Door')) assert.match(report, /passage & reset/)
    assert.equal(checkCircuit(world, contract(text)), report)
    assert.deepEqual(world.ids, original)
  })
}
test('vertical dust climbs and descends, headroom blocks it, 16th dust runs out', async () => {
  const plan = board(cell(lever,0,1,2),cell(dust,1,1,2),cell('stone',2,1,2),cell(dust,2,2,2),cell(dust,3,1,2),cell(lamp,4,1,2))
  const c = await load(plan)
  c.press(c.controls[0]); c.tick()
  assert.deepEqual(c.nodes.filter(i => c.name(i) === 'redstone_wire').map(c.signal), [15,13,14])
  plan.ops.push(cell('stone',1,2,2))
  await assert.rejects(make('拉桿紅石燈',plan), /Disconnected/)
  await assert.rejects(make('拉桿紅石燈',board(cell(lever,0,1,1),['fill',dust,1,1,1,16,1,1],cell(lamp,17,1,1))), /insufficient signal.*=0/)
})
test('analog subtract and compare preserve strength, observer pulses and resets', async () => {
  for (const mode of ['compare','subtract']) {
    const c = await load(board(cell(lever,0,1,3),cell(`comparator[facing=west,mode=${mode}]`,1,1,3),cell(dust,2,1,3),
      cell('redstone_block',1,1,0),cell(dust,1,1,1),cell(dust,1,1,2),cell(lamp,3,1,3)))
    c.press(c.controls[0]); c.tick(); c.tick()
    assert.equal(c.signal(20 * 6 + 3 * 20 + 2), mode === 'compare' ? 15 : 1)
  }
  const c = await load(board(cell(lever,0,1,1),cell('observer[facing=west]',1,1,1),cell(lamp,2,1,1)))
  c.press(c.controls[0]); const trace = [0,1,2].map(() => { c.tick(); return c.on(c.outputs[0],'lit') })
  assert.deepEqual(trace, [false,true,false])
})
test('tests both controls and rejects wrong truth table, delay, order and decorative substitutes', async () => {
  const plan = board(cell(lever,1,1,1),cell(dust,2,1,1),cell(lever,3,1,1),cell(lamp,2,1,2))
  await make('two levers OR gate redstone lamp',plan)
  await assert.rejects(make('two levers AND gate redstone lamp',plan), /Truth table/)
  const chain = switchboard(true)
  chain.ops.push(cell(lamp,1,1,3))
  await make('lever lamp then piston',chain)
  await assert.rejects(make('lever piston then lamp',chain), /Wrong output order/)
  await make('拉桿延時 3 刻紅石燈',switchboard(false,'lever',3))
  await assert.rejects(make('拉桿延時 3 刻紅石燈',switchboard(false)), /Wrong delay/)
  await assert.rejects(make('拉桿紅石燈',board(cell('glowstone',1,1,1))), /Missing functional/)
})
test('refinement with a blocked exit cannot pass on power alone', async () => {
  const text = 'Automatic door with a pressure plate', {plan} = await make(text)
  await assert.rejects(make(text, {size:plan.size, ops:[cell('stone',3,2,2)]},plan), /blocked collision/)
})
test('eight distinct repair attempts after the first draft; abort after assembly prevents publishing', async () => {
  let n = 0
  const controller = new AbortController()
  await assert.rejects(repairCircuit({},undefined,controller.signal,async () => { throw new CircuitError(`Fault ${n}`) },async () => { n++; return {} }), /after 8 automatic repairs/)
  assert.equal(n,8)
  await assert.rejects(repairCircuit({},undefined,controller.signal,async () => { controller.abort(); return {} },assert.fail), {name:'AbortError'})
})

test('AND timing: each lever must be able to complete the chain on tick four', async () => {
  const text = '兩個拉桿與門、紅石火把、中繼器，延時 4 刻紅石燈'
  const { file, report } = await make(text, delayedAnd())
  assert.match(report, /truth table · 2 cycles/)
  assert.equal(checkCircuit(await decode(file), contract(text)), report)
  await assert.rejects(make(text.replace('4 刻', '3 刻'), delayedAnd()), /Wrong delay.*4 ticks, expected 3/)
  await assert.rejects(make('Automatic door', preset('Door with a lever')), /Missing pressure plate/)
  assert.equal(contract('普通木屋，同時有大門同花園').required, false)
})

test('shifted copies of the same wiring fault stop early', async () => {
  let n = 0
  await assert.rejects(repairCircuit({}, undefined, new AbortController().signal,
    async () => { throw new CircuitError(`Disconnected control at (${n}, 1, 2)`) },
    async () => { n++; return {} }), /No progress/)
  assert.equal(n, 2)
})

test('OR chain rejects asymmetric delay and reversed order despite correct final outputs', async () => {
  const chain = delay => board(
    cell(lever,1,1,1), cell(`repeater[delay=${delay},facing=west]`,2,1,1), cell(dust,3,1,1),
    cell('repeater[delay=2,facing=east]',4,1,1), cell(lever,5,1,1), cell(lamp,3,1,0),
    cell('repeater[delay=2,facing=north]',3,1,2), cell('piston[facing=up]',3,1,3),
  )
  const text = 'two levers OR gate with repeater, 2 ticks lamp then piston'
  await make(text, chain(2))
  await assert.rejects(make(text, chain(1)), /Wrong delay from \(1, 1, 1\).*expected 2/)
  await assert.rejects(make(text.replace('lamp then piston', 'piston then lamp'), chain(2)), /Wrong output order: lamp 2, piston 4/)
})

test('AND doorway tests both choices of last lever and rejects blocked passage', async () => {
  const door = delayedAnd()
  door.ops.at(-1)[1] = 'oak_door[facing=north,hinge=left]'
  const text = 'two levers AND gate door, 4 ticks'
  const {file, report} = await make(text, door)
  assert.match(report, /truth table · 2 cycles · passage & reset/)
  assert.equal(checkCircuit(await decode(file), contract(text)), report)
  // The first approach starts on the z=3 side; obstruct the opposite landing.
  door.ops.push(cell('stone',6,2,1))
  await assert.rejects(make(text, door), /blocked collision/)
})
