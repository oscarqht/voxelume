import test from 'node:test'
import assert from 'node:assert/strict'
import { completionURL } from '../src/endpoint.ts'
import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'

const size = [7, 5, 8]
const base = { size, ops: [['shell', 'stone', 0, 0, 0, 6, 4, 7]] }
test('Sponge v3 hollow room and targeted door patch round-trip', async () => {
  const first = await compile(base)
  const before = await decode(first.file)
  assert.deepEqual(before.pasteOffset, [-3, 0, -8])
  assert.equal(before.count, 280 - 90)
  const next = await compile({ size, ops: [['fill', 'air', 3, 1, 7, 3, 3, 7]] }, first.plan)
  const after = await decode(next.file)
  assert.equal(after.count, before.count - 3)
  assert.deepEqual(first.plan, base)
  for (let i = 0; i < before.ids.length; i++)
    assert.equal(after.ids[i], [108, 164, 220].includes(i) ? 0 : before.ids[i])
})
test('reject malformed, oversized, invalid states and out-of-bounds edits', async () => {
  for (const raw of [
    null,
    {},
    { size: [0, 1, 1], ops: base.ops },
    { ...base, size: [192, 192, 192] },
    { ...base, size: [3, 3, 3] },
    ...['lava', 'air', 'oak_stairs[facing=up]'].map((b) => ({
      size,
      ops: [['fill', b, 0, 0, 0, 1, 1, 1]],
    })),
  ])
    await assert.rejects(compile(raw))
})
test('base and full completion URL validation', () => {
  const url = completionURL
  assert.equal(url('https://example.org/v1/'), 'https://example.org/v1/chat/completions')
  assert.equal(
    url('http://localhost:9000/chat/completions'),
    'http://localhost:9000/chat/completions',
  )
  assert.throws(() => url('http://example.org'))
})

test('pasted models URL is normalized to chat without losing query parameters', () => {
  assert.equal(
    completionURL('https://example.org/custom/v1/models/?x=1'),
    'https://example.org/custom/v1/chat/completions?x=1',
  )
})

test('Alpha gateway shortcuts and full URL resolve to the same chat route', () => {
  const root = 'https://ai.alpha.insea.io'
  const chat = root + '/openai/v1/chat/completions'
  for (const path of ['', '/v1', '/openai/', '/openai/v1', '/openai/v1/chat/completions/'])
    assert.equal(completionURL(root + path), chat)
  assert.equal(completionURL('https://api.openai.com'), 'https://api.openai.com/v1/chat/completions')
})

test('single blocks, flat designs and long spans retain their dimensions', async () => {
  for (const [w, h, d] of [[1, 1, 1], [9, 5, 1], [192, 1, 7]]) {
    const { file } = await compile({
      size: [w, h, d],
      ops: [['fill', 'stone', 0, 0, 0, w - 1, h - 1, d - 1]],
    })
    const result = await decode(file)
    assert.deepEqual([result.width, result.height, result.length], [w, h, d])
    assert.equal(result.count, w * h * d)
  }
})
