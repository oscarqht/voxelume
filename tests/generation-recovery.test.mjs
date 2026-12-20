import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, compileGenerated, recoverDraft } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'

const put = (name,x,y,z) => ['fill',name,x,y,z,x,y,z]
const at = (g,x,y,z) => g.palette[g.ids[x + g.width * (z + g.length * y)]]
const run = (plan, base, update = () => {}, signal = new AbortController().signal) =>
  compileGenerated(plan, base, undefined, signal, update)

test('repairs the reported lantern and hanging lights in a single pass without changing the source', async () => {
  const raw = {size:[75,74,32], ops:[put('lantern',74,72,31), put('soul_lantern[hanging=true]',2,3,1)]}
  const original = structuredClone(raw)
  await assert.rejects(compile(raw), /lantern at \(74, 72, 31\)/)
  const stages = []
  const result = await run(raw, undefined, info => stages.push(info.stage))
  assert.deepEqual(stages, ['Repairing placement (1/3)', 'Revalidating build'])
  assert.deepEqual(raw, original)
  assert.equal(result.file.name, 'Voxelume.schem')
  const grid = await decode((await compile(result.plan)).file)
  assert.match(at(grid,74,72,31), /lantern/)
  assert.match(at(grid,74,71,31), /stone/)
  assert.match(at(grid,2,4,1), /chain/)
  assert.match(at(grid,2,3,1), /hanging=true/)
})

test('resuming a draft keeps occupied cells and the original download intact', async () => {
  const raw = {size:[3,4,3], ops:[put('water',1,0,1), put('lantern',1,1,1)]}
  const draft = await recoverDraft(raw)
  const result = await run({size:raw.size,ops:[put('gold_block',0,0,0)]}, draft.plan)
  const grid = await decode(result.file)
  assert.match(at(grid,1,0,1), /water/)
  assert.match(at(grid,1,2,1), /chain/)
  assert.equal((await decode(draft.file)).count, 2)
  assert.deepEqual(draft.plan, raw)
})

const rail = {size:[3,3,3], ops:[put('rail',1,1,1), put('diamond_block',0,0,0)]}
const reply = op => Response.json({content:JSON.stringify({size:rail.size,ops:[op]})})
test('requests a targeted provider correction and strictly validates the merged result', async t => {
  t.mock.method(globalThis,'fetch',async (_,init) => {
    const {messages} = JSON.parse(init.body)
    assert.deepEqual(JSON.parse(messages.at(-1).content).targets, [[1,0,1]])
    return reply(put('oak_planks',1,0,1))
  })
  const result = await run(rail)
  assert.equal(result.plan.ops.length, 3)
  await compile(result.plan)
})

test('rejects a destructive provider response and leaves the original recoverable', async t => {
  const fetch = t.mock.method(globalThis,'fetch',async () => reply(put('stone',0,0,0)))
  await assert.rejects(run(rail), /Rail needs/)
  assert.equal(fetch.mock.callCount(), 3)
  const draft = await recoverDraft(rail)
  assert.equal(draft.file.name, 'Voxelume-unfinished.schem')
  assert.match(at(await decode(draft.file),0,0,0), /diamond_block/)
})

test('cancelling repair stops before the provider request or commit', async t => {
  const fetch = t.mock.method(globalThis,'fetch',async () => reply(put('stone',1,0,1)))
  const control = new AbortController()
  await assert.rejects(run(rail, undefined, () => control.abort(), control.signal), {name:'AbortError'})
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual((await recoverDraft(rail)).plan, rail)
})

test('repairs reversed bounds without clipping or changing the source', async () => {
  const raw = {size:[3,3,3],ops:[['fill','stone',2,0,0,0,0,0]]}
  const result = await run(raw)
  assert.equal((await decode(result.file)).count, 3)
  assert.equal(raw.ops[0][2], 2)
  await assert.rejects(run({size:raw.size,ops:[put('stone',4,0,0)]}), /Invalid operation/)
})

test('a provider correction that fails strict validation is not saved', async t => {
  t.mock.method(globalThis,'fetch',async () => reply(put('water',1,0,1)))
  await assert.rejects(run(rail), /Rail needs/)
  assert.deepEqual((await recoverDraft(rail)).plan, rail)
})
