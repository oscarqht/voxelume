import test from 'node:test'
import assert from 'node:assert/strict'
import { generate, recoverDraft } from '../src/generation.ts'

test('provider mechanisms never reach preview or recovered drafts', async t => {
  const wall = ['fill', 'stone', 0, 0, 0, 2, 0, 0]
  const size = [3, 2, 1]
  const ops = [wall, ['fill', 'minecraft:sticky_piston[facing=east]', 0, 1, 0, 0, 1, 0],
    ['fill', 'redstone_wire', 1, 1, 0, 1, 1, 0]]
  const events = [{ size, ops }, { content: JSON.stringify({ size, ops }) }]
  t.mock.method(globalThis, 'fetch', async () => new Response(events.map(e => JSON.stringify(e)).join('\n') + '\n', {
    headers: { 'Content-Type': 'application/x-ndjson' },
  }))
  const drafts = []
  await assert.rejects(generate([], 'a wall', [], new AbortController().signal, undefined,
    () => {}, plan => drafts.push(plan)), /temporarily unavailable/)
  assert.equal(drafts.length, 2)
  for (const draft of drafts) assert.deepEqual(draft.ops, [wall])
  assert.deepEqual((await recoverDraft(drafts.at(-1))).plan.ops, [wall])
})
