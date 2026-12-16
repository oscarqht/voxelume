import test from 'node:test'
import assert from 'node:assert/strict'
import { activity, readPlan, lines } from '../src/plan-stream.ts'

async function* bytes(text) {
  for (const byte of Buffer.from(text)) yield Uint8Array.of(byte)
}
const event = delta => `data: ${JSON.stringify({ choices: [{ delta }] })}\r\n\r\n`

test('fragmented stream keeps UTF-8 content and ignores non-output fields', async () => {
  const updates = []
  const stream = ': ping\n\n' + event({ role: 'assistant' }) + event({ reasoning_content: 'ignored' }) +
    event({ content: '屋根' }) + event({ content: '🏠' }) + 'data: [DONE]'
  assert.equal(await readPlan(bytes(stream), info => updates.push(info)), '屋根🏠')
  assert.equal(updates[0].characters, 2)
})

test('draft activity counts complete operations only and strips block states', () => {
  const partial = '{"size":[9, 8, 7],"ops":[["shell","oak_stairs[facing=north]",0,0,0,8,7,6],["fill","air",1'
  assert.deepEqual(activity(partial), {
    dimensions: '9 × 8 × 7', operations: 1, material: 'oak stairs', characters: partial.length,
  })
})

test('incomplete, failed and oversized responses cannot produce a plan', async () => {
  const start = event({ content: '{}' })
  for (const end of ['', 'data: {"error":{}}\n', 'data: {"choices":[{"finish_reason":"length"}]}\n'])
    await assert.rejects(readPlan(bytes(start + end), () => {}))
  await assert.rejects(Array.fromAsync(lines(bytes('123'), 2)), /too large/)
})
