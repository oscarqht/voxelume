import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, compileGenerated } from '../src/generation.ts'
import { preset, questions } from '../src/interview.ts'
import { circuit, CircuitError } from '../src/circuit.ts'
import { checkSorter } from '../src/automation-check.ts'
import { checkCircuit, contract } from '../src/circuit-check.ts'
import { repairCircuit } from '../src/circuit-repair.ts'
import { decode } from '../src/schematic.ts'

const door = '3×3 無痕活塞門', sorter = '自動物品分類倉庫'
const make = (text, plan=preset(text), previous) =>
  compileGenerated(plan,previous,undefined,new AbortController().signal,()=>null,undefined,text)
const cell = (b,x,y,z) => ['fill',b,x,y,z,x,y,z]
function settle(c) {
  for (let t=0;t<160;t++) if (!c.tick()) return
  assert.fail('still running')
}
for (const [text,alias,prop] of [[door,'3x3 seamless piston door','vault'],[sorter,'Automatic item sorting warehouse','sorter']]) {
  test(`${text}: request, schematic round trip and translated module`, async () => {
    for (const prompt of [text,alias]) {
      assert.deepEqual(questions(prompt),[])
      assert.equal(contract(prompt)[prop],true)
      const {file,report} = await make(prompt)
      const grid = await decode(file)
      assert.equal(checkCircuit(grid,contract(prompt)),report)
      const initial = grid.ids.slice()
      settle(circuit(grid))
      assert.deepEqual(grid.ids,initial,'export should already contain resting signal strengths')
    }
    const size = preset(text).size.map(n=>n+3)
    const key = prop+'Origin'
    const {plan,report} = await make(text,{size,ops:[],[key]:[1,2,3]})
    assert.ok(!plan[key] && plan.ops.length>20)
    assert.equal((await compile(plan)).report,report)
    await assert.rejects(make(text,{size,ops:[],[key]:[4,2,3]}),/bay needs/)
    await assert.rejects(make(text,preset('Redstone lamp with a lever')),CircuitError)
  })
}

test('double extender relocates its nose, clears nine blocks and resets mid-stroke',async()=>{
  const {file} = await make(door)
  const g = await decode(file), original=g.ids.slice(), c=circuit(g)
  const cellAt = (x,y,z)=>x+g.width*(z+y*g.length)
  for (let k=0;k<3;k++) {
    settle(c)
    c.press(c.controls[0])
    for(let n=0;n<5;n++) c.tick()
    assert.equal(c.name(cellAt(3,4,8)),'sticky_piston')
    if(k) {
      settle(c)
      for(let x=6;x<=8;x++) for(let y=3;y<=5;y++) assert.equal(c.name(cellAt(x,y,9)),'air')
      c.press(c.controls[0]); settle(c)
      assert.equal(c.name(cellAt(4,4,8)),'sticky_piston')
    }
    c.reset()
    assert.deepEqual(g.ids,original)
  }
})

test('reject jam, mismatched finish, missing return pulse, unsafe landing and wrong timing',async()=>{
  const {plan} = await make(door)
  for(const op of [cell('obsidian',4,5,9),cell('gold_block',7,5,9),cell('air',3,4,7),cell('air',7,2,8)])
    await assert.rejects(make('retain the door',{size:plan.size,ops:[op]},plan),CircuitError)
  await assert.rejects(make(door+' 4 ticks',plan),/expected 4/)
})

test('mixed stock pauses at intake, routes duplicate items and unlabelled sticks, never mutates export',async()=>{
  const {file} = await make(sorter)
  const g=await decode(file), original=structuredClone(g.inventories), c=circuit(g)
  const {stock,feeds:[feed],boxes,count}=c.cargo
  stock.get(feed).items.push({slot:5,id:'minecraft:stick',count:2})
  settle(c); assert.equal(count(feed),7)
  c.press(c.controls[0]); c.tick(); c.press(c.controls[0]); settle(c)
  assert.equal(count(feed),6)
  c.press(c.controls[0]); settle(c)
  assert.deepEqual(boxes.map(count),[1,2,1,3])
  assert.deepEqual(g.inventories,original)
  c.reset(); assert.equal(count(feed),5)
  assert.deepEqual(boxes.map(count),[0,0,0,0])
  assert.deepEqual((await decode(file)).inventories,original)
})

test('sorter checks triggers per batch and preserves individual filter slots', async () => {
  const plan = preset(sorter)
  plan.inventories.find(inv => inv.name === 'Intake').items = [{ id: 'gold_ingot', slot: 0, count: 1 }]
  const { file } = await make(sorter, plan)
  for (const [fault, reason] of [
    ['missing', /Batch 2 comparator .*never reached strength 3/],
    ['unexpected', /Batch 1 comparator .*unexpectedly reached strength 3/],
    ['swapped', /Hopper .*slot 0: expected .*iron_ingot.*got .*stick/],
  ]) {
    const grid = await decode(file), layer = grid.width * grid.length
    const c = circuit(grid), { press, signal, tick } = c
    const iron = c.cargo.hoppers.find(i => c.cargo.stock.get(i).items[0]?.id === 'minecraft:iron_ingot' && c.cargo.count(i) === 45)
    const gold = c.nodes.find(i => c.name(i) === 'comparator' && c.cargo.stock.get(i+c.direction(i)).items[0].id === 'minecraft:gold_ingot')
    let presses = 0
    c.press = input => { presses++; return press(input) }
    c.signal = i => {
      if (fault === 'missing' && presses === 3 && i === gold) return 2
      if (fault === 'unexpected' && presses === 1 && i+c.direction(i) === iron && signal(gold) >= 3) return 3
      return signal(i)
    }
    c.tick = () => {
      const pending = tick()
      if (fault === 'swapped' && presses === 1 && !pending) {
        const [seed, filler] = c.cargo.stock.get(iron).items
        seed.slot = 1; filler.slot = 0
      }
      return pending
    }
    assert.throws(() => checkSorter(c, layer), reason)
  }
})

test('wrong routing, cut dust, broken comparator, depleted seed and full output fail acceptance',async()=>{
  const {plan} = await make(sorter)
  for(const op of [cell('hopper[facing=west]',5,5,6),cell('air',3,4,4),cell('air',6,4,5)])
    await assert.rejects(make('keep sorting',{size:plan.size,ops:[op]},plan),CircuitError)
  const full = Array.from({length:27},(_,slot)=>({id:'stone',count:64,slot}))
  for (const inv of [{pos:[3,4,6],items:[]},{pos:[6,3,7],items:full}])
    await assert.rejects(make('keep sorting',{size:plan.size,ops:[],inventories:[inv]},plan),CircuitError)
})

test('repair re-runs fixed contract, rejects decoration and preserves failed stock evidence',async()=>{
  const broken=preset(sorter)
  broken.ops.push(cell('air',6,4,4))
  let attempt=0
  const result=await repairCircuit(broken,undefined,new AbortController().signal,p=>make(sorter,p),async message=>{
    if (!attempt++) { assert.match(message,/gold_ingot/); return preset('Redstone lamp with a lever') }
    return preset(sorter)
  })
  assert.equal(attempt,2)
  assert.match(result.report,/stock conserved/)
})

test('vault warehouse: two independent controls, translated bays and saved edits', async () => {
  const text = door+'同'+sorter
  const {plan,file,report} = await make(text)
  assert.deepEqual(questions(text),[])
  assert.match(report,/3 lanes walked.*stock conserved/)
  assert.equal((await compile(plan)).report,report)
  const g = await decode(file)
  assert.equal(checkCircuit(g,contract(text)),report)
  const c=circuit(g), {feeds:[feed],boxes,count}=c.cargo
  const gate=c.controls.find(i=>i!==c.intakeControl)
  settle(c)
  c.press(gate); settle(c)
  assert.equal(count(feed),5)
  c.press(c.intakeControl)
  for(let t=0;t<10;t++) c.tick()
  assert.ok(c.cargo.busy())
  c.press(gate); settle(c)
  assert.deepEqual(boxes.map(count),[1,2,1,1])
  assert.equal(c.name(7+g.width*(20+4*g.length)),'stone_bricks')
  c.reset(); settle(c)
  assert.equal(count(feed),5)
  const bays={size:[28,10,15],ops:[],vaultOrigin:[0,2,0],sorterOrigin:[14,0,0]}
  assert.equal((await make(text,bays)).report,report)
  await assert.rejects(make(text,{...bays,sorterOrigin:[13,0,0]}),/Overlapping/)
  for (const op of [cell('air',6,4,4),cell('air',3,4,18)])
    await assert.rejects(make('keep both',{size:plan.size,ops:[op]},plan),CircuitError)
})

test('named bins cannot be swapped while preserving total stock',async()=>{
  const plan=preset(sorter)
  for (const inv of plan.inventories) {
    if (inv.name==='Iron') inv.name='Gold'
    else if (inv.name==='Gold') inv.name='Iron'
  }
  await assert.rejects(make(sorter,plan),/Misrouted/)
})
