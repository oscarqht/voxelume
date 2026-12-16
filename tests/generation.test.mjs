import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, completionURL } from '../src/generation.ts'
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
  const url = (endpoint) => completionURL({ endpoint, model: 'vision', key: '' })
  assert.equal(url('https://example.org/v1/'), 'https://example.org/v1/chat/completions')
  assert.equal(
    url('http://localhost:9000/chat/completions'),
    'http://localhost:9000/chat/completions',
  )
  assert.throws(() => url('http://example.org'))
})

import { latestModels } from '../src/models.ts'
import { providerURL } from '../src/generation.ts'

test('model discovery uses the same provider root and URL validation', () => {
  assert.equal(
    providerURL('https://example.org/custom/v1/chat/completions/?x=1', 'models'),
    'https://example.org/custom/v1/models?x=1',
  )
  assert.equal(
    providerURL('https://example.org/v1/models/', 'models'),
    'https://example.org/v1/models',
  )
  assert.equal(
    providerURL('https://example.org/v1/models', 'chat/completions'),
    'https://example.org/v1/chat/completions',
  )
  assert.equal(providerURL('https://example.org', 'models'), 'https://example.org/v1/models')
  assert.throws(() => providerURL('http://example.org', 'models'))
})
test('latest versions by variant, namespace and snapshot date, not lexical order', () => {
  const ids = [
    'gpt-4o',
    'gpt-5.10',
    'gpt-5.9',
    'gpt-5.10-2026-01-01',
    'gpt-4o-mini',
    'gpt-5.2-mini',
    'gpt-5-nano',
    'org/gpt-5.1',
    'claude-3-5-sonnet-20240101',
    'claude-sonnet-4-6',
    'gemini-2.5-pro',
    'gemini-3-pro',
    'vision-2024-05-01',
    'vision-2025-02-01',
    'vision-2025-02-01',
    'text-embedding-3-large',
    'gpt-image-1',
    'whisper-1',
  ]
  const expected = [
    'gpt-5.10',
    'gpt-5.2-mini',
    'gpt-5-nano',
    'org/gpt-5.1',
    'claude-sonnet-4-6',
    'gemini-3-pro',
    'vision-2025-02-01',
  ]
  assert.deepEqual(latestModels(ids.map((id) => ({ id }))).sort(), expected.sort())
})
test('respect modality metadata and ignore malformed records', () => {
  assert.deepEqual(
    latestModels([
      null,
      {},
      { id: 'text', architecture: { input_modalities: ['text'] } },
      { id: 'render', output_modalities: ['image'] },
      { id: 'disabled', capabilities: { vision: false } },
      { id: 'custom', input_modalities: ['text', 'image'] },
    ]),
    ['custom'],
  )
})
