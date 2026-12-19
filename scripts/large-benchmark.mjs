import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { mesh, stride } from '../src/mesh.ts'
import { capacity } from '../src/capacity.ts'
import { stages } from '../src/sections.ts'
import assert from 'node:assert/strict'
import { writeFile, mkdir } from 'node:fs/promises'
const mode = process.argv[2]
assert.ok(['sparse', 'dense', 'small'].includes(mode))
const size = { sparse: [2048, 64, 64], dense: [1024, 64, 64], small: [16, 12, 16] }[mode]
const [w, h, d] = size,
  start = performance.now(),
  rss = process.memoryUsage().rss
const n = mode === 'small' ? 1 : 16,
  step = w / n
const sections = Array.from(
  { length: n },
  (_, i) => `Lane ${i + 1} from ${i * step} to ${(i + 1) * step - 1}`,
)
function operations(i) {
  const x = i * step
  return mode === 'sparse'
    ? Array.from({ length: step }, (_, k) => [
        'fill',
        k % 2 ? 'stone' : 'stone_bricks',
        x + k,
        0,
        0,
        x + k,
        1,
        2,
      ])
    : [['fill', 'stone', x, 0, 0, x + step - 1, h - 1, d - 1]]
}
let calls = 0
const simulated = async () => {
  const section = calls++
  if (n === 1) return { size, ops: operations(0) }
  return section
    ? { section, page: 1, more: false, summary: sections[section - 1], size, ops: operations(section - 1) }
    : { size, sections, design: 'Aligned lanes along x' }
}
const raw = await stages(
  mode === 'small' ? 'room' : 'huge lanes',
  undefined,
  { pages: [] },
  new AbortController().signal,
  simulated,
  () => {},
  () => true,
)
assert.deepEqual(
  raw.ops,
  sections.flatMap((_, i) => operations(i)),
)
let result = await compile(raw)
const compiled = performance.now()
for (const x of [0, w - 1])
  result = await compile({ size, ops: [['fill', 'gold_block', x, 0, 0, x, 0, 0]] }, result.plan)
const grid = await decode(result.file)
assert.deepEqual([grid.width, grid.height, grid.length], size)
assert.equal(grid.count, mode === 'sparse' ? w * 6 : w * h * d)
for (let x = 0; x < w; x++)
  assert.match(grid.palette[grid.ids[x]], x === 0 || x === w - 1 ? /gold_block/ : /stone/)
const decoded = performance.now(),
  batches = mesh(grid),
  end = performance.now()
const faces = batches.reduce((s, b) => s + b.vertices.length / (stride * 4), 0)
assert.ok(faces > 0)
console.log({
  mode,
  size,
  sections: n,
  requests: calls,
  ops: result.plan.ops.length,
  blocks: grid.count,
  faces,
  schematicBytes: result.file.size,
  compileMs: Math.round(compiled - start),
  twoEditsAndDecodeMs: Math.round(decoded - compiled),
  meshMs: Math.round(end - decoded),
  totalMs: Math.round(end - start),
  startMiB: Math.round(rss / 2 ** 20),
  peakRSSMiB: Math.round(process.resourceUsage().maxRSS / 1024),
})
await mkdir('outputs/adaptive', { recursive: true })
await writeFile('outputs/adaptive/' + mode + '.schem', new Uint8Array(await result.file.arrayBuffer()))
if (mode === 'dense') {
  console.log(
    'Simulated 1 GiB memory hint vs default:',
    capacity([1000, 100, 40], 100, 1),
    capacity([1000, 100, 40], 100, 4),
  )
  assert.throws(() => capacity([2048, 64, 64], 1, 1), /memory/)
  console.log('2048 x 64 x 64 refused before allocation at 1 GiB hint')
}
