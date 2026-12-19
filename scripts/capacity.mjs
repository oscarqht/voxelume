import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'
import { checkFinish } from '../src/plan-stream.ts'
for (const [size, n] of [
  [[193, 1, 1], 1],
  [[129, 128, 128], 1],
  [[1, 1, 1], 1201],
  [[125, 125, 125], 9],
]) {
  const ops = Array(n).fill(['fill', 'stone', 0, 0, 0, ...size.map((x) => x - 1)])
  try {
    console.log(size, n, (await decode((await compile({ size, ops })).file)).count, 'blocks')
  } catch (e) {
    console.log(size, n, e.message)
  }
}
try {
  checkFinish('length')
} catch (e) {
  console.log(e.message)
}
