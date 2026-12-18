import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { atmosphere, cloudMask, solar } from '../src/atmosphere.ts'
import { mesh, stride } from '../src/mesh.ts'

test('sunlight follows the active camera, depth buffer and daytime shadow direction', () => {
  const sky = atmosphere(new T.Scene(), new T.Group())
  const sun = new T.DirectionalLight(), camera = new T.PerspectiveCamera()
  sun.castShadow = true
  const { pass, prepare } = sky.sunlight(sun)
  const depth = new T.DepthTexture(8, 8)
  for (const heading of [152, 332]) {
    const noon = solar(720, heading)
    sky.light(noon)
    prepare(camera, depth)
    assert.ok(pass.enabled)
    assert.ok(pass.uniforms.solarDir.value.equals(noon.sun))
    assert.equal(pass.uniforms.lightSpace.value, sun.shadow.matrix)
    assert.equal(pass.uniforms.eyeWorld.value, camera.matrixWorld)
    assert.equal(pass.uniforms.sceneDepth.value, depth)
  }
  prepare(camera, null)
  assert.ok(!pass.enabled)
  sky.options.haze = false
  prepare(camera, depth)
  assert.ok(!pass.enabled)
  sky.options.haze = true
  sky.light(solar(0, 152))
  prepare(camera, depth)
  assert.ok(!pass.enabled)
})

test('cloud coverage decreases from the model center toward the edges', () => {
  const n = 64, cells = cloudMask(n), center = (n - 1) / 2
  const bands = Array.from({ length: 5 }, () => ({ filled: 0, total: 0 }))
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    const distance = Math.hypot(x - center, z - center)
    const band = bands[Math.min(4, Math.floor(distance / 8))]
    band.total++
    if (cells[z * n + x]) band.filled++
  }
  const cover = bands.map(band => band.filled / band.total)
  assert.ok(cover[0] > .2 && cover[4] < .05)
  for (let i = 1; i < cover.length; i++) assert.ok(cover[i] < cover[i - 1])
})

test('cloud underside stays at Java world Y across orbit scales and elevations', () => {
  const scene = new T.Scene(), model = new T.Group()
  const sky = atmosphere(scene, model)
  const clouds = scene.getObjectByName('Clouds')
  clouds.geometry.computeBoundingBox()
  for (const [height, elevation, scale] of [[15, 64, 1], [82, 151, .6], [120, 211, 2]]) {
    model.position.y = -7 * scale
    model.scale.setScalar(scale)
    sky.options.elevation = elevation
    sky.frame(new T.PerspectiveCamera(), { height, width: 0, length: 0 }, new T.Material(), false)
    const bottom = clouds.position.y + clouds.geometry.boundingBox.min.y * clouds.scale.y
    const base = model.position.y - height / 2 * scale
    assert.ok(Math.abs(elevation + (bottom - base) / scale - 192.33) < 1e-8)
  }
})

test('cloud patches have closed outer edges, matching normals and no internal walls', () => {
  const scene = new T.Scene()
  atmosphere(scene, new T.Group())
  const { geometry, material } = scene.getObjectByName('Clouds')
  assert.equal(material.transparent, false)
  const { position, normal } = geometry.attributes
  const vertices = new Map(), edges = new Map()
  const ids = Array.from({ length: position.count }, (_, i) => {
    const key = new T.Vector3().fromBufferAttribute(position, i).toArray().join(',')
    const n = new T.Vector3().fromBufferAttribute(normal, i)
    if (!vertices.has(key)) vertices.set(key, { id: i, n })
    const vertex = vertices.get(key)
    assert.ok(vertex.n.equals(n))
    return vertex.id
  })
  const indices = geometry.index.array
  for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = ids[indices[i + j]], b = ids[indices[i + (j + 1) % 3]]
      const edge = Math.min(a, b) * position.count + Math.max(a, b)
      edges.set(edge, (edges.get(edge) ?? 0) + 1)
    }
  }
  assert.ok(edges.size > 0)
  for (const count of edges.values()) assert.equal(count, 2)
})

test('solar cycle wraps, reverses at night and preserves altitude when rotated', () => {
  const noon = solar(720, 0), night = solar(0, 0)
  assert.equal(noon.day, 1)
  assert.equal(night.day, 0)
  assert.ok(night.sun.distanceTo(solar(1440, 0).sun) < 1e-10)
  assert.ok(night.key.distanceTo(noon.key) < 1e-10)
  assert.ok(solar(360, 0).sun.x < -.99 && solar(1080, 0).sun.x > .99)
  assert.equal(noon.sun.y, solar(720, 90).sun.y)
  assert.ok(solar(720, 90).sun.x > .4)
})

test('water depth follows contiguous cells without changing source blocks', () => {
  const ids = Uint16Array.of(1, 1, 0, 1)
  const [batch] = mesh({ width: 1, length: 1, height: 4, ids, palette: ['air', 'water'] })
  assert.equal(batch.waterDepth.length, batch.vertices.length / stride)
  assert.equal(Math.max(...batch.waterDepth), 2)
  assert.deepEqual([...ids], [1, 1, 0, 1])
})
