import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, generate } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'

const size = [141, 178, 79]
const base = { size, ops: Array.from({length: 945}, (_, i) => {
  const x = i % 141, y = Math.floor(i / 141)
  return ['fill', 'red_concrete', x, y, 0, x, y, 0]
}) }
const marker = ['fill', 'gold_block', 140, 177, 78, 140, 177, 78]
function simulate(t, responses) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    calls.push(JSON.parse(options.body).messages)
    return Response.json({ content: JSON.stringify(responses.shift()) })
  })
  return calls
}
const edit = (controller = new AbortController(), update = () => {}) =>
  generate([], 'Add a gold marker', [], controller.signal, base, update)

test('existing build: supply unchanged size for a delta, preserve all 945 operations and ignore empty moves', async t => {
  const calls = simulate(t, [{ ops: [marker], moves: [] }])
  const result = await compile(await edit(), base)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].at(-1).content[0].text.includes(JSON.stringify(base.ops)))
  assert.deepEqual(result.plan.size, size)
  assert.deepEqual(result.plan.ops, [...base.ops, marker])
  assert.equal((await decode(result.file)).count, 946)
  await assert.rejects(compile({ size, ops: [marker], moves: [{source: 0, pos: [1,1,1]}] }, base), /actor moves/)
})

test('reject shrink and request a corrected delta against the unchanged build', async t => {
  const calls = simulate(t, [{size: [140,178,79], ops:[marker]}, {size, ops:[marker]}])
  assert.deepEqual((await edit()).ops, [marker])
  assert.match(calls[1][0].content, /original size \[141,178,79\]/)
  assert.deepEqual(calls[0].at(-1), calls[1].at(-1))
})

test('invalid coordinates never commit or trigger more than one correction', async t => {
  const bad = {ops: [['fill','stone',0,0,0,141,0,0]]}
  const calls = simulate(t, [bad,bad])
  await assert.rejects(edit(), /Invalid edit: Edit operation 1/)
  assert.equal(calls.length, 2)
  assert.equal(base.ops.length, 945)
})

test('cancel before correction stops the second request', async t => {
  const calls = simulate(t, [{ops: []}])
  const controller = new AbortController()
  await assert.rejects(edit(controller, () => controller.abort()), {name:'AbortError'})
  assert.equal(calls.length, 1)
})
