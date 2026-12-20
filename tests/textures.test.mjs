import test from 'node:test'
import assert from 'node:assert/strict'
import { faceTexture } from '../src/blocks.ts'
import { pixels } from '../src/pixels.ts'
import { mesh, stride } from '../src/mesh.ts'
import { readPack } from '../src/pack.ts'

test('grass, horizontal logs, facing and partial block mappings', () => {
  assert.deepEqual([2, 0, 3].map(i => faceTexture('grass_block', i)), ['grass_block_top', 'grass_block_side', 'dirt'])
  for (const [index, axis] of [...'xyz'].entries()) {
    for (let face = 0; face < 6; face++)
      assert.equal(faceTexture(`oak_log[axis=${axis}]`, face), face >> 1 === index ? 'oak_log_top' : 'oak_log')
  }
  assert.equal(faceTexture('furnace[facing=west,lit=true]', 1), 'furnace_front_on')
  assert.equal(faceTexture('furnace[facing=west]', 0), 'furnace_side')
  assert.equal(faceTexture('cherry_stairs', 2), 'cherry_planks')
  assert.equal(faceTexture('stone_brick_slab', 4), 'stone_bricks')
})

test('slabs crop side UVs rather than squeezing a whole tile', () => {
  const [{vertices}] = mesh({palette:['air', 'oak_slab'], ids:new Uint16Array([1]), width:1, height:1, length:1})
  const span = index => {
    const values = [0,1,2,3].map(v => vertices[v * stride + index])
    return Math.max(...values) - Math.min(...values)
  }
  assert.equal(span(10), span(9) / 2)
})

test('original tiles are distinct, deterministic and preserve cutouts and translucent glass', () => {
  const names = 'oak_planks birch_planks oak_log oak_log_top stone granite andesite bricks diamond_ore gold_ore'.split(' ')
  assert.equal(new Set(names.map(n => Buffer.from(pixels(n)).toString('hex'))).size, names.length)
  assert.equal(pixels('stone').length, 1024)
  assert.deepEqual(pixels('stone'), pixels('stone'))
  assert.ok(pixels('oak_leaves').some((v,i) => i % 4 === 3 && v === 0))
  assert.ok(pixels('glass').some((v,i) => i % 4 === 3 && v > 0 && v < 255))
})

test('built-in wall pigments and vertex brightness do not mark block boundaries', () => {
  for (const name of ['stone', 'oak_planks', 'bricks', 'cobblestone', 'glass', 'grass_block_side', 'sand']) {
    const tile = pixels(name)
    assert.equal(new Set(new Uint32Array(tile.buffer)).size, 1, name)
    const [{ vertices }] = mesh({ palette: ['air', name], ids: new Uint16Array(6).fill(1), width: 3, height: 2, length: 1 })
    const brightness = new Set()
    for (let i = 0; i < vertices.length; i += stride) {
      if (vertices[i + 5] === 1) brightness.add(vertices[i + 6])
    }
    assert.equal(brightness.size, 1, name)
  }
})

test('reject oversized and malformed packs before decoding images', async () => {
  await assert.rejects(readPack({size: 65 * 1024 ** 2}, []), /64 MB/)
  await assert.rejects(readPack(new Blob(['not a pack']), []), /Invalid/)
})


test('beacon renders separate glass, obsidian and emissive crystal surfaces in one cell', () => {
  const batches = mesh({ width: 1, height: 1, length: 1, palette: ['air', 'beacon'], ids: Uint16Array.of(1) })
  assert.deepEqual(batches.map(b => b.group), [0, 1, 3])
  assert.deepEqual(batches[0].tiles, ['beacon_glass', 'obsidian', 'beacon'])
  const glass = pixels('beacon_glass')
  assert.ok(glass[3] > 180 && glass[(8*16+8)*4+3] < 60)
  const core = pixels('beacon')
  const center = (8*16+8)*4
  assert.ok(core[center+1] > core[center]+60 && core[center+2] > core[center]+60)
  const crystal = batches.find(b => b.group === 3).vertices
  for (let i = 0; i < crystal.length; i += stride)
    assert.ok(Math.abs(crystal[i]) <= 5/16 && Math.abs(crystal[i+2]) <= 5/16)
})

test('beacon beam starts at the crystal only with a complete mineral base and open sky', () => {
  const palette = ['air', 'beacon', 'iron_block', 'gold_block', 'diamond_block', 'emerald_block', 'netherite_block', 'glass', 'stone', 'tinted_glass']
  const ids = new Uint16Array(27)
  ids.set([2,3,4,5,6,2,3,4,5])
  ids[13] = 1
  const beams = () => mesh({ width: 3, height: 3, length: 3, palette, ids })[0].beams
  assert.deepEqual(beams(), [[0, 5/16, 0]])
  ids[22] = 7
  assert.equal(beams().length, 1)
  for (const roof of [8, 9]) {
    ids[22] = roof
    assert.equal(beams(), undefined)
  }
  ids[22] = 0
  ids[0] = 0
  assert.equal(beams(), undefined)
})
