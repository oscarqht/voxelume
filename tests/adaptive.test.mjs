import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, generate } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { capacity } from '../src/capacity.ts'
import { draftReader } from '../src/plan-stream.ts'
import { context, stages } from '../src/sections.ts'
const size = [2048, 32, 32],
  outline = { size, design: 'stone road', sections: ['west', 'east'] }
const op = (x) => ['fill', 'stone', x, 0, 0, x, 0, 0]
const part = (section, x, page = 1, more = false) => ({
  size,
  section,
  page,
  more,
  summary: 'road',
  ops: [op(x)],
})
const run = (request, state, signal = new AbortController().signal) =>
  stages(
    'huge road',
    undefined,
    state,
    signal,
    request,
    () => {},
    () => true,
  )

test('output limit switches to a shared manifest, paginates, retries and joins without replay', async (t) => {
  const responses = [null, outline, part(1, 0, 1, true), null, part(1, 1, 2), part(2, 2047)]
  const calls = []
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    calls.push(JSON.parse(options.body).messages[0].content)
    const item = responses.shift()
    return new Response(
      JSON.stringify(item ? { content: JSON.stringify(item) } : { error: 'Provider output limit reached.' }) +
        '\n',
      { headers: { 'content-type': 'application/x-ndjson' } },
    )
  })
  const plan = await generate([], 'road', [], new AbortController().signal, undefined, () => {})
  assert.equal(calls.length, 6)
  assert.match(calls[4], /section 1, page 2/)
  assert.match(calls[5], /stone road/)
  assert.deepEqual(plan.ops, [op(0), op(1), op(2047)])
})

test('cancel during second section, resume only that section', async () => {
  const controller = new AbortController(),
    state = { pages: [] },
    queue = [outline, part(1, 0)]
  await assert.rejects(
    run(
      async () => {
        if (!queue.length) controller.abort()
        return queue.shift()
      },
      state,
      controller.signal,
    ),
    { name: 'AbortError' },
  )
  assert.equal(state.pages.length, 1)
  const result = await run(async (instruction) => {
    assert.match(instruction, /section 2, page 1/)
    return part(2, 1)
  }, state)
  assert.deepEqual(result.ops, [op(0), op(1)])
})

test('wrong, repeated and out of bounds pages never complete, retry bounded', async () => {
  for (const bad of [part(1, 1), part(2, 0), part(2, 2048), { ...part(2, 2), size: [2, 2, 2] }]) {
    const state = { pages: [part(1, 0)], outline }
    let calls = 0
    await assert.rejects(
      run(async () => {
        calls++
        return bad
      }, state),
      /section response/,
    )
    assert.equal(calls, 2)
    assert.equal(state.pages.length, 1)
  }
})

test('batch adaptation precedes refusal; repeated overlays and impossible dimensions guarded', async () => {
  assert.ok(capacity([1000, 100, 40], 1, 1).batch < capacity([1000, 100, 40], 1, 4).batch)
  assert.throws(() => capacity([2048, 64, 64], 1, 1), /memory/)
  assert.throws(() => capacity([65536, 1, 1], 1), /16-bit/)
  await assert.rejects(
    compile({ size: [1024, 128, 128], ops: Array(25).fill(['fill', 'stone', 0, 0, 0, 1023, 127, 127]) }),
    /processing budget/,
  )
})

test('large draft stream and cumulative refinements round-trip without truncating earlier edits', async () => {
  const ops = Array.from({ length: 1300 }, (_, x) => op(x))
  let count = 0
  const scan = draftReader((dims, batch) => {
    assert.deepEqual(dims, size)
    count += batch.length
  })
  const text = JSON.stringify({ size, ops })
  for (let i = 0; i < text.length; i += 113) scan(text.slice(i, i + 113))
  assert.equal(count, 1300)
  let result = await compile({ size, ops })
  for (let x = 1300; x < 1303; x++) result = await compile({ size, ops: [op(x)] }, result.plan)
  assert.equal(result.plan.ops.length, 1303)
  assert.equal((await decode(result.file)).count, 1303)
  assert.ok(JSON.stringify(context(result.plan)).length < text.length / 2)
})

test('chunked gzip supports multibyte VarInts across chunk boundaries', async () => {
  const ops = Array.from({ length: 144 }, (_, i) => [
    'fill',
    `oak_leaves[distance=${1 + (i % 7)},persistent=${i % 2 === 0},waterlogged=${i % 3 === 0}]`,
    i,
    0,
    0,
    i,
    0,
    0,
  ])
  const colors =
    'white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black'.split(
      ' ',
    )
  for (const material of [
    'wool',
    'concrete',
    'terracotta',
    'stained_glass',
    'carpet',
    'concrete_powder',
    'glazed_terracotta',
    'stained_glass_pane',
    'shulker_box',
  ])
    for (const color of colors) {
      const i = ops.length
      ops.push(['fill', `${color}_${material}`, i, 0, 0, i, 0, 0])
    }
  ops.push(['fill', 'gold_block', 0, 31, 31, 2047, 31, 31])
  const grid = await decode((await compile({ size, ops })).file)
  assert.ok(grid.ids.at(-1) > 127)
  assert.match(grid.palette[grid.ids.at(-1)], /gold_block/)
})
