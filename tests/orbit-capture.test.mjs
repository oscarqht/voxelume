import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PerspectiveCamera, Vector3 } from 'three'
import { fitOrbitProjection, orbitCapture, rotationSize } from '../src/orbit-capture.ts'

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`)

test('rotation samples the click pose and an evenly spaced seam without altering live controls', () => {
  const target = new Vector3(8, 4, -12)
  const camera = new PerspectiveCamera(31, 1.5, .02, 1000)
  camera.position.set(35, 24, 48)
  camera.zoom = 1.25
  camera.setViewOffset(1200, 800, 80, 20, 1200, 800)
  camera.lookAt(target)
  const center = target.clone(), start = camera.clone()
  const capture = orbitCapture(camera, target, 'circle')
  const rotationFrames = 80
  // Simulate live auto-rotate and panning while the first frame is pending.
  camera.position.set(40, 20, 60)
  target.set(6, 5, -4)
  capture.frame(0)
  close(start.position.distanceTo(capture.camera.position), 0)
  assert.deepEqual(capture.camera.quaternion.toArray(), start.quaternion.toArray())
  close(capture.camera.zoom, start.zoom)
  assert.deepEqual(capture.camera.projectionMatrix, start.projectionMatrix)
  const positions = []
  for (let i = 0; i < rotationFrames; i++) {
    capture.frame(i / rotationFrames)
    const offset = capture.camera.position.clone().sub(center)
    close(offset.length(), start.position.distanceTo(center))
    close(offset.y, start.position.y - center.y)
    const direction = new Vector3(0, 0, -1).applyQuaternion(capture.camera.quaternion)
    close(direction.dot(offset.clone().normalize()), -1)
    positions.push(offset.setY(0))
  }
  for (let i = 0; i < positions.length; i++) {
    close(positions[i].angleTo(positions[(i + 1) % positions.length]), 2 * Math.PI / rotationFrames)
  }
  assert.deepEqual(camera.position.toArray(), [40, 20, 60])
  assert.deepEqual(target.toArray(), [6, 5, -4])
})

test('rotation resolution is bounded with even video dimensions and preserves aspect', () => {
  assert.deepEqual(rotationSize(2400, 1600, 480), [480, 320])
  assert.deepEqual(rotationSize(1600, 2400, 480), [320, 480])
  assert.deepEqual(rotationSize(480, 320, 720), [720, 480])
  assert.deepEqual(rotationSize(1, 1000, 320), [2, 320])
})

for (const path of ['sway', 'figure-eight']) {
  test(`${path} keeps the click framing and passes through center with a continuous seam`, () => {
    const target = new Vector3(4, 2, -7)
    const camera = new PerspectiveCamera(35, 1.4)
    camera.position.copy(target).add(new Vector3(0, 4, 20))
    camera.lookAt(target)
    const capture = orbitCapture(camera, target, path)
    const sample = (phase) => {
      capture.frame(phase)
      const offset = capture.camera.position.clone().sub(target)
      close(offset.length(), camera.position.distanceTo(target))
      const direction = new Vector3(0, 0, -1).applyQuaternion(capture.camera.quaternion)
      close(direction.dot(offset.clone().normalize()), -1)
      return offset
    }
    const start = sample(0)
    assert.deepEqual(capture.camera.quaternion.toArray(), camera.quaternion.toArray())
    assert.ok(sample(.25).x < 0 && sample(.75).x > 0)
    close(sample(.5).distanceTo(start), 0)
    const y = [sample(.125).y, sample(.375).y, sample(.625).y, sample(.875).y]
    if (path === 'sway') y.forEach(value => close(value, start.y))
    else assert.ok(y[0] > start.y && y[1] < start.y && y[2] > start.y && y[3] < start.y)
    const step = 1e-5
    const incoming = start.clone().sub(sample(1 - step)).divideScalar(step)
    const outgoing = sample(step).sub(start).divideScalar(step)
    assert.ok(outgoing.length() > 1 && incoming.distanceTo(outgoing) / outgoing.length() < .001)
  })
}

test('widescreen footage expands the click view without stretching or altering the live camera', () => {
  for (const aspect of [1, 2]) {
    const live = new PerspectiveCamera(35, aspect)
    const capture = orbitCapture(live, new Vector3(), 'circle').camera
    fitOrbitProjection(capture, 16 / 9)
    const [x, y] = [0, 5].map(i => capture.projectionMatrix.elements[i])
    const [liveX, liveY] = [0, 5].map(i => live.projectionMatrix.elements[i])
    close(y / x, 16 / 9)
    close(liveY / liveX, aspect)
    assert.ok(x <= liveX && y <= liveY && (x === liveX || y === liveY))
  }
})
