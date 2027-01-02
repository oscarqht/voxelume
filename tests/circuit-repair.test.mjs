import assert from 'node:assert/strict'
import test from 'node:test'
import { circuit } from '../src/circuit.ts'
import { repairCircuit } from '../src/circuit-repair.ts'
import { switchboard } from '../src/designs.ts'
import { compile, recoverDraft } from '../src/generation.ts'

const blocked = switchboard(true)
blocked.ops.push(['fill', 'obsidian', 7, 1, 2, 7, 1, 2])
const assemble = (draft, required) => compile(draft, undefined, undefined, required)

test('distinguishes a blocked lane, build edge, and 13th block; allows exactly 12', async () => {
  await assert.rejects(compile(blocked), /\(5, 1, 2\) facing east is blocked by obsidian at \(7, 1, 2\)/)
  function push(count, space) {
    const width = 2 + count + space
    const ids = new Uint16Array(width * 3)
    ids.set([1, 2, ...Array(count).fill(3)], width)
    const c = circuit({ width, length: 3, ids, palette: ['air', 'lever[powered=true]', 'piston[facing=east]', 'stone'] })
    c.tick()
    assert.equal(c.name(width + 2), 'piston_head')
  }
  push(12, 1)
  assert.throws(() => push(13, 1), /13th block.*push limit is 12/)
  assert.throws(() => push(4, 0), /build edge/)
})

test('repairs an invalid draft, rejecting a lamp substituted for the pistons', async () => {
  const calls = []
  const result = await repairCircuit(blocked, undefined, new AbortController().signal, assemble, async (text, status) => {
    calls.push(status)
    assert.match(text, /blocked by obsidian/)
    if (calls.length === 1) assert.ok(text.includes(JSON.stringify(blocked.ops)))
    else assert.match(text, /removed the piston/)
    return switchboard(calls.length === 2)
  })
  assert.deepEqual(calls, ['Repairing circuit · 1 of 8', 'Repairing circuit · 2 of 8'])
  assert.ok(result.file.size > 0)
})

test('stops after two identical bad repairs, without retrying provider or cancellation errors', async () => {
  const controller = new AbortController()
  const run = retry => repairCircuit(blocked, undefined, controller.signal, assemble, retry)
  let calls = 0
  await assert.rejects(run(async () => { calls++; return blocked }), /after 2 automatic repairs.*obsidian/)
  assert.equal(calls, 2)
  await assert.rejects(run(async () => { calls++; throw Error('Provider unavailable') }), /Provider unavailable/)
  assert.equal(calls, 3)
  await assert.rejects(run(async () => { controller.abort(); return blocked }), { name: 'AbortError' })
})


test('unfinished drafts keep usable operations but cannot bypass completed circuit checks', async () => {
  const result = await recoverDraft({ ...blocked, ops: [null, ...blocked.ops, ['fill', 'fake', 1, 1, 1, 1, 1, 1]] })
  assert.equal(result.plan.ops.length, blocked.ops.length)
  assert.equal(result.file.name, 'Voxelume-unfinished.schem')
  await assert.rejects(compile(result.plan), /blocked by obsidian/)
  await assert.rejects(recoverDraft({ size: blocked.size, ops: [null] }, switchboard(true)))
  await assert.rejects(recoverDraft({ ...blocked, size: [65535, 512, 5] }), /too large/)
})
