import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PerspectiveCamera, Vector3 } from 'three'
import { orbitCapture, rotationFPS, rotationFrames, rotationSize } from '../src/orbit-capture.ts'

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`)

test('rotation samples the click pose and an evenly spaced seam without altering live controls', () => {
  const target = new Vector3(8, 4, -12)
  const camera = new PerspectiveCamera(31, 1.5, .02, 1000)
  camera.position.set(35, 24, 48)
  camera.zoom = 1.25
  camera.setViewOffset(1200, 800, 80, 20, 1200, 800)
  camera.lookAt(target)
  const center = target.clone(), start = camera.clone()
  const capture = orbitCapture(camera, target)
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
    capture.frame(i)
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
  close(rotationFrames / rotationFPS, 4)
  assert.deepEqual(camera.position.toArray(), [40, 20, 60])
  assert.deepEqual(target.toArray(), [6, 5, -4])
})

test('rotation resolution is bounded with even video dimensions and preserves aspect', () => {
  assert.deepEqual(rotationSize(2400, 1600), [480, 320])
  assert.deepEqual(rotationSize(1600, 2400), [320, 480])
  assert.deepEqual(rotationSize(431, 307), [432, 308])
  assert.deepEqual(rotationSize(1, 1000), [2, 480])
})
