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

test('provider framing can exceed 4 MiB without losing a small plan', async () => {
  const plan = '{"size":[1,1,1],"ops":[["fill","stone",0,0,0,0,0,0]]}'
  const frame = `data: ${JSON.stringify({ id: 'a'.repeat(64), object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: { reasoning_content: 'token' }, finish_reason: null }] })}\n\n`
  const batch = Buffer.from(frame.repeat(256))
  async function* stream() {
    for (let n = 0; n < 4 * 1024 * 1024; n += batch.length) yield batch
    yield Buffer.from(event({ content: plan }) + 'data: [DONE]\n\n')
  }
  assert.equal(await readPlan(stream(), () => {}), plan)
})

test('stop includes the last delta and does not wait for transport shutdown', async () => {
  async function* stream() {
    yield Buffer.from('data: {"choices":[{"delta":{"content":"final"},"finish_reason":"stop"}]}\n\n')
    throw Error('socket reset after completion')
  }
  assert.equal(await readPlan(stream(), () => {}), 'final')
})

test('DONE cannot turn a filtered response into a successful plan', async () => {
  const stream = event({ content: '{}' }) + 'data: {"choices":[{"finish_reason":"content_filter"}]}\n\ndata: [DONE]\n'
  await assert.rejects(readPlan(bytes(stream), () => {}), /filter/)
})

test('the plan budget still applies to UTF-8 bytes, not character count', async () => {
  async function* stream() {
    yield Buffer.from(event({ content: '屋'.repeat(1_400_000) }) + 'data: [DONE]\n')
  }
  await assert.rejects(readPlan(stream(), () => {}), /Plan too large/)
})

test('byte-split SSE emits only complete operations in order before DONE', async () => {
  const size = [3, 3, 3]
  const ops = [['shell', 'stone', 0, 0, 0, 2, 2, 2], ['fill', 'air', 1, 1, 2, 1, 1, 2]]
  const text = JSON.stringify({ summary: '🏡 "ops": [["]"]]', size, ops })
  const received = []
  async function* stream() {
    for (const content of text) yield* bytes(event({ content }))
    assert.deepEqual(received, ops)
    yield* bytes('data: [DONE]\n')
  }
  assert.equal(await readPlan(stream(), () => {}, (dims, batch) => {
    assert.deepEqual(dims, size)
    received.push(...batch)
  }), text)
})
