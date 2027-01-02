import assert from 'node:assert/strict'
import test from 'node:test'
import { circuit } from '../src/circuit.ts'
import { checkCircuit, contract } from '../src/circuit-check.ts'
import { repairCircuit } from '../src/circuit-repair.ts'
import { compileGenerated } from '../src/generation.ts'
import { preset, questions } from '../src/interview.ts'
import { decode } from '../src/schematic.ts'

const build = (text, plan = preset(text), base) =>
  compileGenerated(plan, base, undefined, new AbortController().signal, () => {}, undefined, text)
const cell = (block, x, z) => ['fill', block, x, 1, z, x, 1, z]
async function load(text, plan) {
  const { file, report } = await build(text, plan)
  const world = await decode(file), before = world.ids.slice()
  assert.equal(checkCircuit(world, contract(text)), report)
  assert.deepEqual(world.ids, before)
  return circuit(world)
}
function press(c, n = 0) {
  c.press(c.controls[n])
  for (let t = 0; t < 40; t++) if (!c.tick()) return c.outputs.map(i => Number(c.on(i, 'lit')))
  assert.fail('Circuit did not settle')
}

test('XOR staircase lighting switches from either end, OR fails specifically on 11', async () => {
  const c = await load('雙控樓梯燈')
  assert.deepEqual([0, 1, 0, 1, 1, 0, 1, 0].map(n => press(c, n)[0]), [1, 0, 1, 0, 1, 0, 1, 0])
  const or = preset('XOR staircase lamp')
  or.ops = [or.ops[0], cell('lever[face=floor]', 1, 2), cell('redstone_wire', 2, 2),
    cell('lever[face=floor]', 3, 2), cell('redstone_lamp', 2, 3)]
  await assert.rejects(build('兩個拉桿異或門紅石燈', or), /Truth table 11/)
  assert.equal(preset('XOR staircase lamp inside a castle'), undefined)
})

test('side lock holds both values and follows data on unlock; decorative lock fails', async () => {
  const c = await load('中繼器鎖存器')
  assert.deepEqual([0, 1, 0, 1, 1, 0, 1, 0].map(n => press(c, n)[0]), [1, 1, 1, 0, 0, 0, 1, 0])
  const broken = preset('repeater D latch')
  broken.ops.push(cell('repeater[facing=south]', 3, 2))
  await assert.rejects(build('repeater D latch', broken), /D latch hold failed/)
})

test('ordinary and waxed copper bulbs store a bit through release in either orientation', async () => {
  for (const wax of ['', 'waxed_']) for (const age of ['', 'exposed_', 'weathered_', 'oxidized_']) {
    const plan = preset('單掣記憶燈')
    for (const op of plan.ops.slice(1)) {
      op[1] = op[1].replace('copper_bulb', wax + age + 'copper_bulb')
      if (wax) {
        op[2] = op[5] = 7 - op[2]
        op[1] = op[1].replace('west', 'east')
      }
    }
    const c = await load('T flip-flop lamp', plan)
    assert.deepEqual([press(c), press(c), press(c)], [[1], [0], [1]])
    c.reset()
    assert.deepEqual(press(c), [1])
  }
  await assert.rejects(build('button toggles lamp', preset('lamp with a button')), /Memory after press 1/)
})

test('binary carry propagates and rolls over twice, without resetting between presses', async () => {
  for (const bits of [2, 3, 4]) {
    const text = `${bits}-bit binary counter`
    assert.deepEqual(questions(text), [])
    const c = await load(text)
    for (let n = 1; n <= 2 << bits; n++)
      assert.equal(parseInt(press(c).reverse().join(''), 2), n % (1 << bits))
  }
  assert.match((await build('三位元二進制計數器')).report, /3-bit counter/)
  await assert.rejects(build('8-bit binary counter', preset('4-bit binary counter')), /supported/)
})

test('refinement keeps the count contract; repair must restore the broken carry', async () => {
  const text = '3位元二進制計數器'
  const { plan } = await build(text)
  const broken = { size: plan.size, ops: [cell('air', 5, 3)] }
  const retry = []
  const result = await repairCircuit(broken, plan, new AbortController().signal,
    draft => build('Polish the floor', draft, plan), async (_, stage, reason) => {
      retry.push(reason)
      return { size: plan.size, ops: [cell('redstone_wall_torch[facing=east,lit=true]', 5, 3)] }
    })
  assert.equal(retry.length, 1)
  assert.match(retry[0], /Memory after press 2/)
  assert.match(result.report, /carry & wrap/)
})

test('observer pulses survive delayed repeaters on both edges; verify width, delay, payload and reset', async () => {
  const text = '偵測器脈衝延長器'
  const c = await load(text)
  const piston = c.outputs[0]
  for (let edge = 0; edge < 4; edge++) {
    c.press(c.controls[0])
    const trace = Array.from({ length: 11 }, () => {
      c.tick()
      return Number(c.name(piston + 2) === 'gold_block')
    })
    assert.equal(trace.join(''), '00000111100')
    assert.equal(c.name(piston + 1), 'gold_block')
  }
  c.press(c.controls[0]); c.tick(); c.tick(); c.reset()
  assert.equal(c.tick(), false)
  await build('observer 4-tick pulse extender delay 5 ticks', preset(text))
  await assert.rejects(build('偵測器脈衝延長至3刻', preset(text)), /Wrong pulse/)
  await assert.rejects(build('observer pulse extender delay 4 ticks', preset(text)), /Wrong delay/)
  const short = preset(text)
  short.ops.push(cell('repeater[facing=west,delay=1]', 3, 3))
  await assert.rejects(build(text, short), /Wrong pulse/)
})
