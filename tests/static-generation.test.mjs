import test from 'node:test'
import assert from 'node:assert/strict'
import { generate, recoverDraft } from '../src/generation.ts'

test('requested mechanisms survive provider streaming and draft recovery', async t => {
  const wall = ['fill', 'stone', 0, 0, 0, 2, 0, 0]
  const size = [3, 2, 1]
  const ops = [wall, ['fill', 'minecraft:sticky_piston[facing=east]', 0, 1, 0, 0, 1, 0],
    ['fill', 'redstone_wire', 1, 1, 0, 1, 1, 0]]
  const events = [{ size, ops }, { content: JSON.stringify({ size, ops }) }]
  t.mock.method(globalThis, 'fetch', async () => new Response(events.map(e => JSON.stringify(e)).join('\n') + '\n', {
    headers: { 'Content-Type': 'application/x-ndjson' },
  }))
  const drafts = []
  const result = await generate([], 'a piston with redstone', [], new AbortController().signal, undefined,
    () => {}, plan => drafts.push(plan))
  assert.deepEqual(result.ops, ops)
  assert.deepEqual(drafts.at(-1).ops, ops)
  const recovered = await recoverDraft(drafts.at(-1))
  assert.equal(recovered.plan.ops[1][1], 'sticky_piston[facing=east]')
  assert.equal(recovered.plan.ops[2][1], 'redstone_wire')
})
