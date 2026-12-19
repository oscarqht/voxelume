import test from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { circuit } from '../src/circuit.ts'
import { player } from '../src/movement.ts'
import { questions, preset } from '../src/interview.ts'
import { switchboard, cottage } from '../src/designs.ts'
const load = async (plan) => decode((await compile(plan)).file)
const run = (c, n = 24) => {
  for (let i = 0; i < n; i++) c.tick()
}
test('interview: ordinary, specified, contextual and delegated requests', () => {
  assert.deepEqual(questions('an oak tree'), [])
  assert.equal(questions('a retractable floor').length, 2)
  assert.equal(questions('a full floor with a redstone button').length, 1)
  assert.equal(questions('change the piston door', 'a lever-operated piston door').length, 0)
  assert.deepEqual(questions('redstone gate, you decide'), [])
  const prompt =
    'Furnished cottage with entire retractable floor, two buttons toggle until pressed again'
  assert.deepEqual(questions(prompt), [])
  assert.equal(preset(prompt).size[0], 14)
})
test('static builds have no circuit', async () =>
  assert.equal(
    circuit(await load({ size: [1, 1, 1], ops: [['fill', 'stone', 0, 0, 0, 0, 0, 0]] })),
    undefined,
  ))
for (const rows of [4, 5, 6])
  test(`2×${rows} Sponge round trip: all cells retract, latch and return through alternating controls`, async () => {
    const world = await load(cottage(rows)),
      c = circuit(world),
      initial = world.ids.slice()
    assert.equal(c.outputs.length, 2 * rows)
    assert.equal(c.controls.length, 2)
    for (let turn = 0; turn < 6; turn++) {
      c.press(c.controls[turn % 2])
      run(c, 40)
      for (let x = 6; x <= 7; x++)
        for (let z = 6; z < 6 + rows; z++)
          assert.equal(c.name(x + world.width * (z + 4 * world.length)), turn % 2 ? 'oak_planks' : 'air')
      if (turn % 2) assert.deepEqual(world.ids, initial)
    }
    c.press(c.controls[1])
    run(c)
    c.reset()
    assert.deepEqual(world.ids, initial)
  })
test('same collision grid allows falling to the cellar and walking back up without jumping', async () => {
  const world = await load(cottage()),
    c = circuit(world),
    p = player({ ...world, spawn: { x: 7.5, y: 5, z: 10.5 } })
  const move = (forward, t) =>
    p.move({ forward, right: 0, lift: 0, jump: false, fast: false }, 0, t, false)
  move(0, 1)
  assert.equal(p.pos.y, 5)
  c.press(c.controls[0])
  run(c)
  move(0, 1)
  assert.equal(p.pos.y, 1)
  move(1, 1.2)
  assert.equal(p.pos.y, 5)
  assert.ok(p.pos.z < 6)
})
test('delayed lever, button, pressure plate and two-high doorway', async () => {
  for (const control of ['lever', 'stone_button', 'stone_pressure_plate']) {
    const c = circuit(await load(switchboard(false, control, 3)))
    c.press(c.controls[0])
    run(c, 2)
    assert.match(c.state(c.outputs[0]), /lit=false/)
    run(c, 3)
    assert.match(c.state(c.outputs[0]), /lit=true/)
    run(c)
    assert.equal(c.state(c.outputs[0]).includes('lit=true'), control === 'lever')
  }
  const world = await load(switchboard(true)),
    c = circuit(world),
    initial = world.ids.slice()
  c.press(c.controls[0])
  run(c)
  assert.ok(c.outputs.every((i) => c.name(i + 2) === 'stone_bricks'))
  c.press(c.controls[0])
  run(c)
  assert.deepEqual(world.ids, initial)
})
test('reject missing support, obstruction, disconnected dust, unsupported timing and states', async () => {
  for (const [door, block, x, y, re] of [
    [false, 'air', 1, 0, /placement/],
    [true, 'obsidian', 7, 1, /blocked/],
    [false, 'air', 2, 1, /Disconnected/],
    [false, 'repeater[delay=5]', 3, 1, /Unsupported/],
    [false, 'observer', 1, 1, /Disconnected/],
    [false, 'observer[facing=sideways]', 1, 1, /Unsupported/],
  ]) {
    const plan = switchboard(door)
    plan.ops.push(['fill', block, x, y, 2, x, y, 2])
    await assert.rejects(compile(plan), re)
  }
})
test('recommended wall entrance opens both cells, and ordinary door and lamp route locally', async () => {
  for (const text of ['Piston door with a lever', 'Redstone lamp with a lever']) assert.ok(preset(text))
  const world = await load(preset('Secret entrance with a lever')),
    c = circuit(world)
  assert.ok(c.outputs.every((i) => c.name(i + 2) === 'stone_bricks'))
  c.press(c.controls[0])
  run(c)
  assert.ok(c.outputs.every((i) => c.name(i + 2) === 'air'))
})
test('refinement cannot obstruct a sliding deck or desynchronize the banks', async () => {
  const { plan } = await compile(cottage())
  const size = plan.size
  await assert.rejects(
    compile({ size, ops: [['fill', 'bookshelf', 6, 5, 6, 6, 5, 6]] }, plan),
    /Blocked deck/,
  )
  await assert.rejects(
    compile(
      { size, ops: [['fill', 'repeater[facing=west,delay=4,powered=true]', 3, 4, 6, 3, 4, 6]] },
      plan,
    ),
    /timing/,
  )
})
test('custom torch inverter retains requirements on refinement', async () => {
  const raw = {
    size: [5, 4, 3],
    requirements: 'Use an inverted lever',
    ops: [
      ['fill', 'stone', 1, 1, 1, 1, 1, 1],
      ['fill', 'lever[face=wall,facing=west,powered=false]', 0, 1, 1, 0, 1, 1],
      ['fill', 'redstone_torch[lit=true]', 1, 2, 1, 1, 2, 1],
      ['fill', 'redstone_lamp[lit=true]', 2, 2, 1, 2, 2, 1],
    ],
  }
  const { plan } = await compile(raw)
  const next = await compile({ size: raw.size, ops: [['fill', 'glass', 4, 0, 1, 4, 0, 1]] }, plan)
  assert.equal(next.plan.requirements, raw.requirements)
  const c = circuit(await decode(next.file))
  c.press(c.controls[0])
  run(c)
  assert.match(c.state(c.outputs[0]), /lit=false/)
})
