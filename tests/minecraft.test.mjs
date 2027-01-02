import test from 'node:test'
import assert from 'node:assert/strict'
import { compileGenerated } from '../src/generation.ts'
import { contract } from '../src/circuit-check.ts'
import { repairCircuit } from '../src/circuit-repair.ts'
import { switchboard } from '../src/designs.ts'
import { liftDesign } from '../src/lift-design.ts'
import { preset } from '../src/interview.ts'
import { minecraftScenario } from '../app/api/models/minecraft-scenario.ts'
import { minecraft, minecraftVerdict } from '../app/api/models/minecraft.ts'
import { delayedAnd, serverAnd } from './redstone-logic.mjs'

const signal = new AbortController().signal
const build = async (text, plan = preset(text)) => (await compileGenerated(plan, undefined, undefined, signal, () => {}, undefined, text)).file
const and = 'Two levers AND gate with repeater and redstone lamp, 4 ticks'
const automatic = 'Automatic door with a pressure plate'

const ordered = 'two levers OR gate with repeater, 2 ticks lamp then piston'
function orChain(reverse = false, leftDelay = 1) {
  const cell = (block, x, z) => ['fill', block, x,1,z, x,1,z]
  const lamp = 'redstone_lamp', piston = 'piston[facing=up]'
  return { size: [8,5,6], ops: [
    ['fill', 'stone', 0,0,0, 7,0,5],
    cell('lever[face=floor]',1,2), cell(`repeater[delay=${leftDelay},facing=west]`,2,2),
    cell('redstone_wire[power=0]',3,2), cell('repeater[delay=1,facing=east]',4,2), cell('lever[face=floor]',5,2),
    cell('repeater[delay=1,facing=south]',3,1), cell(reverse ? piston : lamp,3,0),
    cell('repeater[delay=3,facing=north]',3,3), cell(reverse ? lamp : piston,3,4),
  ] }
}

test('strict schematic replay rejects reversed order and a slower left input before starting Java', async () => {
  for (const [plan, error] of [[orChain(true), /Wrong output order/], [orChain(false, 2), /Wrong delay/]]) {
    const file = await build('lever lamp and piston', plan)
    await assert.rejects(minecraftScenario(file, contract(ordered)), error)
  }
})

test('lift replay includes empty recall and continuous round trips ending at home', async () => {
  const text = 'Three-floor passenger elevator'
  const { steps, width, length } = await minecraftScenario(await build(text), contract(text))
  assert.deepEqual(steps.map(a => Math.floor(a.deck / (width*length))+1), [4,12,4,12,8,4,8,12,4])
  assert.deepEqual(steps.map(a => a.riding), [false,false,false,true,true,true,true,true,true])
})

test('compiled replay retains actual control order, all truth rows, both last levers, timing and Walk lanes', async () => {
  const scenario = await minecraftScenario(await build(and, delayedAnd()), contract(and))
  const primary = scenario.steps.filter(s => s.primary)
  assert.equal(new Set(scenario.steps.map(s => s.controls.join())).size, 4)
  assert.equal(primary.length, 4)
  assert.equal(new Set(primary.map(s => s.pressed[0])).size, 2)
  assert.ok(primary.every(s => s.edges[0] === 4))
  const door = await minecraftScenario(await build(automatic), contract(automatic))
  assert.equal(door.steps.filter(s => s.lane).length, 2)
  assert.ok(door.steps.slice(1).every(s => s.edges[0] === 0 && !s.outputs[0]))
  const counter = '3-bit binary counter'
  assert.equal((await minecraftScenario(await build(counter), contract(counter))).steps.length, 17)
})

test('missing, malformed and inconsistent verdicts cannot pass or request a repair', () => {
  const steps = [{ duration: 84 }, { duration: 210 }]
  for (const raw of ['', 'null', '{}', 'not JSON', ...[
    { completed: 1, ticks: 84 }, { completed: 2, ticks: 293 }, { completed: 2, ticks: 294, fault: '' },
    { completed: 1, ticks: 83, fault: 'step 1 tick 0 initial; observed x' },
    { completed: 0, ticks: 0, fault: 'broken server' }, { completed: -1, ticks: 0 }, { completed: 1.5, ticks: 84 },
  ].map(item => JSON.stringify(item))]) assert.throws(() => minecraftVerdict(raw, steps), /unavailable/)
  assert.match(minecraftVerdict('{"completed":2,"ticks":294}', steps), /2 checks · 294 game ticks/)
})

test('missing server or cancellation cannot produce a verdict or spend a repair', async () => {
  const file = await build(automatic), rules = contract(automatic)
  const jar = process.env.VOXELUME_MINECRAFT_JAR
  process.env.VOXELUME_MINECRAFT_JAR = 'missing-gametest-server.jar'
  try {
    await assert.rejects(repairCircuit({}, undefined, signal, () => minecraft.verify(file, rules, signal), assert.fail), /unavailable/)
    process.env.VOXELUME_MINECRAFT_JAR = 'package.json' // Present but not the pinned server.
    await assert.rejects(repairCircuit({}, undefined, signal, () => minecraft.verify(file, rules, signal), assert.fail), /unavailable/)
    await assert.rejects(minecraft.verify(file, rules, AbortSignal.abort()), { name: 'AbortError' })
  } finally {
    if (jar === undefined) delete process.env.VOXELUME_MINECRAFT_JAR
    else process.env.VOXELUME_MINECRAFT_JAR = jar
  }
})

// Explicit opt-in: the normal unit suite never downloads or starts a JVM.
if (process.env.VOXELUME_LIVE_MINECRAFT === '1') {
  for (const text of ['Redstone lamp with a lever', automatic, 'Door with a button', 'Piston door with a lever',
    '3×3 無痕活塞門', '自動物品分類倉庫', '3×3 無痕活塞門同自動物品分類倉庫',
    'XOR staircase lamp', 'T flip-flop lamp', 'Repeater D latch', 'Observer pulse extender',
    '3-bit binary counter', 'Two-floor passenger elevator', 'Three-floor passenger elevator']) {
    test('Minecraft 26.1: ' + text, async () => {
      const file = await build(text), bytes = await file.arrayBuffer()
      assert.match(await minecraft.verify(file, contract(text), signal), /Minecraft Java 26.1.*game ticks/)
      assert.deepEqual(await file.arrayBuffer(), bytes)
    })
  }
  test('Minecraft 26.1: gold-only intake then a full refill, preserving filter slots', async () => {
    const text = '自動物品分類倉庫，使用比較器', plan = preset('自動物品分類倉庫')
    assert.ok(contract(text).parts.includes('comparator'))
    plan.inventories.find(inv => inv.name === 'Intake').items = [{ id: 'gold_ingot', slot: 0, count: 1 }]
    const file = await build(text, plan)
    assert.match(await minecraft.verify(file, contract(text), signal), /5 checks · 1700 game ticks/)
  })
  test('Minecraft 26.1: lamp before delayed sticky pistons, two cycles', async () => {
    const text = 'lever lamp then piston'
    const chain = switchboard(true)
    chain.ops.push(['fill', 'redstone_lamp', 0,1,3, 0,1,3])
    assert.match(await minecraft.verify(await build(text, chain), contract(text), signal), /5 checks/)
  })
  for (const reverse of [false, true]) {
    const text = reverse ? ordered.replace('lamp then piston', 'piston then lamp') : ordered
    test('Minecraft 26.1: ' + text, async () => {
      const file = await build(text, orChain(reverse))
      assert.match(await minecraft.verify(file, contract(text), signal), /13 checks · 1092 game ticks/)
    })
  }
  test('Minecraft rejects a powered OR junction whose side lamp never lights', async () => {
    const cell = (block, x, z) => ['fill', block, x,1,z, x,1,z]
    const file = await build(ordered, { size: [8,5,6], ops: [
      ['fill','stone',0,0,0,7,0,5], cell('lever[face=floor]',1,1), cell('repeater[delay=2,facing=west]',2,1),
      cell('redstone_wire[north=side,east=side,west=side,south=side,power=0]',3,1),
      cell('repeater[delay=2,facing=east]',4,1), cell('lever[face=floor]',5,1),
      cell('redstone_lamp',3,0), cell('repeater[delay=2,facing=north]',3,2), cell('piston[facing=up]',3,3),
    ] })
    await assert.rejects(minecraft.verify(file, contract(ordered), signal),
      /Minecraft Java.*\(3, 1, 0\): expected redstone_lamp active=true.*lit=false.*dust\(3, 1, 1\)=15/)
  })
  // The local lamp turns off immediately. Java adds four game ticks even though
  // the endpoints agree, breaking order or just one branch of a timed pair.
  for (const [text, error] of [
    ['lever lamp then piston', /Minecraft Java.*wrong order: lamp 6, piston 4/],
    ['two levers with redstone lamps after 1 tick', /Minecraft Java.*first requested output at game tick 6, expected 2/],
  ]) test('Minecraft rejects falling-edge mismatch: ' + text, async () => {
    const cell = (block, x, z) => ['fill', block, x,1,z, x,1,z]
    const branch = contract(text).piston
      ? [cell('repeater[delay=2,facing=north]',1,3), cell('piston[facing=up]',1,4)]
      : [cell('lever[face=floor]',5,1), cell('repeater[delay=1,facing=west]',6,1), cell('redstone_lamp',7,1)]
    const file = await build(text, { size: [9,5,6], ops: [
      ['fill','stone',0,0,0,8,0,5], cell('lever[face=wall,facing=west]',0,2), cell('stone',1,2),
      cell('redstone_wall_torch[facing=east,lit=true]',2,2), cell('redstone_lamp[lit=true]',3,2), ...branch,
    ] })
    await assert.rejects(minecraft.verify(file, contract(text), signal), error)
  })
  test('Minecraft rejects an express lift opening F2 mid-trip despite correct final doors', async () => {
    const text = 'Three-floor passenger elevator', plan = liftDesign()
    plan.ops.push(['fill', 'air', 10,8,14, 10,8,14])
    const file = await build(text, plan)
    await assert.rejects(minecraft.verify(file, contract(text), signal),
      /Minecraft Java.*step 1 tick \d+.*\(9, 8, 11\): unsafe open door.*comparator/)
  })
  test('Minecraft rejects a lift missing its upper stop even if the platform reaches the correct Y', async () => {
    const text = 'Three-floor passenger elevator', plan = liftDesign()
    plan.ops.push(['fill', 'air', 9,13,9, 9,13,9])
    await assert.rejects(minecraft.verify(await build(text, plan), contract(text), signal),
      /Minecraft Java.*step 1 tick \d+.*\(9, 11, 10\): deck overran destination/)
  })
  test('cancelling a running server and timing out are not circuit faults', async t => {
    const file = await build(automatic), rules = contract(automatic)
    const controller = new AbortController()
    const running = minecraft.verify(file, rules, controller.signal)
    const queued = new AbortController()
    const waiting = minecraft.verify(file, rules, queued.signal)
    const cancelQueued = setTimeout(() => queued.abort(), 300)
    try { await assert.rejects(waiting, { name: 'AbortError' }) }
    finally { clearTimeout(cancelQueued) }
    const timer = setTimeout(() => controller.abort(), 1500)
    try { await assert.rejects(running, { name: 'AbortError' }) }
    finally { clearTimeout(timer) }
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    t.mock.method(AbortSignal, 'timeout', () => timeout(300))
    await assert.rejects(minecraft.verify(file, rules, signal), /timed out/)
  })
  test('real server rejects preview false positive, then replays a corrected AND gate', async () => {
    let fixes = 0
    const report = await repairCircuit(delayedAnd(), undefined, signal, async plan => {
      const file = await build(and, plan)
      return minecraft.verify(file, contract(and), signal)
    }, async (instruction, stage, reason) => {
      assert.match(reason, /Minecraft Java.*step [01] tick 84.*\(6, 1, 2\): expected redstone_lamp active=false.*lit=true.*dust/)
      assert.match(instruction, /powered supports/)
      assert.equal(++fixes, 1)
      return serverAnd()
    })
    assert.equal(fixes, 1)
    assert.match(report, /16 checks/)
  })
}
