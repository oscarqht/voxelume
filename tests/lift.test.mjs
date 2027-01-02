import assert from 'node:assert/strict'
import { test } from 'node:test'
import { circuit, CircuitError } from '../src/circuit.ts'
import { contract, checkCircuit } from '../src/circuit-check.ts'
import { compileGenerated, compile } from '../src/generation.ts'
import { preset, questions } from '../src/interview.ts'
import { liftDesign } from '../src/lift-design.ts'
import { decode } from '../src/schematic.ts'
import { player } from '../src/movement.ts'

const text =
  'Build a three-floor elevator with automatic doors on each floor and carry the player to the selected level'
const make = (plan, request = text, base) =>
  compileGenerated(plan, base, undefined, new AbortController().signal, () => {}, undefined, request)
const cell = (b, x, y, z) => ['fill', b, x, y, z, x, y, z]

test('a door alone cannot pass even when the request mentions no redstone', async () => {
  for (const [request, count] of [
    [text, 3],
    ['四層載人升降機，每層有自動門', 4],
    ['两层电梯', 2],
    ['5-storey lift', 5],
    ['elevator', 3],
  ]) {
    const rules = contract(request)
    assert.equal(rules.elevator, count)
    assert.ok(rules.required && !rules.plate)
    assert.deepEqual(questions(request), [])
    await assert.rejects(
      make(preset('Automatic door with a pressure plate'), request),
      /Missing .*floor elevator/,
    )
  }
  assert.equal(contract('lift the roof of a cottage').elevator, 0)
  assert.equal(contract('elevator with stone floor').elevator, 3)
  assert.throws(() => preset('十二層升降機'), /2–6/)
  assert.throws(() => preset('seven floor elevator'), /2–6/)
  assert.equal(preset('hotel with an elevator'), undefined)
  await assert.rejects(make(liftDesign(2)), /Expected 3 floors/)
})

for (const n of [2, 3, 4, 5, 6])
  test(`${n} floors: walk on and off, express and local in both directions after schematic roundtrip`, async () => {
    const request = `${n}-floor redstone elevator with buttons and automatic doors`
    const { file, report, plan } = await make(preset(request), request)
    const world = await decode(file),
      snapshot = world.ids.slice(),
      palette = [...world.palette]
    assert.match(report, new RegExp(`${2 * n} Walk rides`))
    assert.equal(plan.circuitIntent, request)
    assert.equal(checkCircuit(world, contract(request)), report)
    assert.deepEqual(world.ids, snapshot)
    assert.deepEqual(world.palette, palette)
  })

test('a shifted bay compiles to editable blocks and cannot silently regress on refinement', async () => {
  const raw = { size: [23, 20, 20], elevatorOrigin: [2, 2, 1], ops: [cell('gold_block', 0, 0, 0)] }
  const { plan, report } = await make(raw)
  assert.ok(!('elevatorOrigin' in plan))
  assert.equal((await compile(plan)).report, report)
  assert.equal(raw.ops.length, 1)
  await assert.rejects(
    make({ size: raw.size, ops: [cell('air', 11, 4, 9)] }, 'Polish the lobby', plan),
    /Missing .*floor elevator/,
  )
  await assert.rejects(make({ ...raw, elevatorOrigin: [5, 0, 0] }), /bay needs/)
})

test('the preview drive cannot substitute for both missing F2 brakes', async () => {
  const design = liftDesign()
  design.ops.push(cell('air', 7, 9, 9), cell('air', 7, 4, 7))
  await assert.rejects(make(design), /Expected east-facing F2 brake at \(7, 9, 9\), found air/)
})

test('reject broken motors, blocked deck, missing headroom, wrong door timing, broken bus and unsafe exits', async () => {
  for (const [op, error] of [
    [cell('air', 9, 2, 7), /Missing .*floor elevator/],
    [cell('obsidian', 9, 9, 10), /Lift blocked/],
    [cell('obsidian', 9, 13, 10), /headroom blocked/],
    [cell('repeater[facing=north,delay=1]', 11, 8, 10), /interlock|unsafe door/],
    [cell('air', 9, 2, 6), /stopped at Y4/],
    [cell('air', 9, 6, 6), /unsafe door at \(9, 8, 11\)/],
    [cell('air', 6, 9, 12), /missing controls|button/],
    [cell('stone', 9, 9, 14), /Blocked exit|Unsafe landing/],
    [cell('air', 9, 7, 14), /Unsafe landing/],
  ]) {
    const design = liftDesign()
    design.ops.push(op)
    await assert.rejects(
      make(design),
      (e) => e instanceof CircuitError && error.test(e.message),
      JSON.stringify(op),
    )
  }
})

test('doorway holds the drive, a second request cannot reroute it, reset restores moving nodes', async () => {
  const world = await decode((await make(liftDesign())).file),
    initial = world.ids.slice()
  const c = circuit(world),
    l = c.lift,
    nodes = c.nodes.slice()
  const body = player({ ...world, spawn: l.spawn })
  const walk = () =>
    body.move({ forward: 1, right: 0, lift: 0, jump: false, fast: false }, 0, 1 / 60, false)
  for (let i = 0; i < 10; i++) c.tick(body.pos)
  for (let i = 0; i < 47; i++) walk()
  assert.ok(body.pos.z > 11 && body.pos.z < 11 + 3 / 16)
  assert.ok(l.threshold(body.pos))
  c.press(l.stops[2].button)
  for (let i = 0; i < 30; i++) assert.equal(c.tick(body.pos), true)
  assert.equal(l.height(), 4)
  assert.ok(c.on(l.stops[0].gate, 'open'))
  for (let i = 0; i < 9; i++) walk()
  assert.ok(l.aboard(body.pos))
  let seen = []
  for (let i = 0; i < 100; i++) {
    const pending = c.tick(body.pos)
    if (body.pos.y === 6) c.press(l.stops[1].button)
    if (seen.at(-1) !== body.pos.y) seen.push(body.pos.y)
    assert.equal(body.pos.y, l.height())
    if (!pending) break
  }
  assert.deepEqual(seen, [4, 5, 6, 7, 8, 9, 10, 11, 12])
  assert.ok(c.on(l.stops[2].gate, 'open'))
  c.reset()
  assert.deepEqual(world.ids, initial)
  assert.deepEqual(c.nodes, nodes)
  assert.equal(l.busy, false)
})
