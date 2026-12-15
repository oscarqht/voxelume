import { test } from 'node:test'
import assert from 'node:assert/strict'
import { player, spawnPoint } from '../src/movement.ts'
import { controllerInput } from '../src/explore.ts'

const rest = { right: 0, forward: 0, lift: 0, jump: false, fast: false }
function world() {
  const ids = new Uint16Array(5 * 5 * 5)
  ids.fill(1, 0, 25)
  return {
    width: 5,
    height: 5,
    length: 5,
    ids,
    palette: ['air', 'stone', 'oak_slab', 'oak_stairs[facing=north]', 'glass', 'short_grass'],
    spawn: { x: 2.5, y: 1, z: 4.5 },
  }
}
test('Walk collides with glass; free flight goes through and can land again', () => {
  const w = world()
  w.ids[25 + 2 + 5 * 2] = 4
  const p = player(w)
  p.move({ ...rest, forward: 1 }, 0, 0.6, false)
  assert.ok(p.pos.z >= 3.28 && p.pos.z < 3.33)
  p.move({ ...rest, forward: 1 }, 0, 0.35, true)
  assert.ok(p.pos.z < 2)
  p.move({ ...rest, lift: 1 }, 0, 1, true)
  assert.equal(p.pos.y, 7)
  p.land()
  assert.equal(p.pos.y, 1)
  p.pos.x = -50
  p.land()
  assert.equal(p.pos.x, -50)
  assert.equal(p.pos.y, 0)
})
test('Half steps, stairs and head clearance', () => {
  for (const [id, y] of [
    [2, 1.5],
    [3, 2],
  ]) {
    const w = world()
    w.ids[25 + 2 + 5 * 3] = id
    const p = player(w)
    p.move({ ...rest, forward: 1 }, 0, 0.24, false)
    assert.equal(p.pos.y, y)
  }
  const w = world()
  w.ids[25 + 2 + 5 * 3] = 2
  w.ids[75 + 2 + 5 * 3] = 1
  const p = player(w)
  p.move({ ...rest, forward: 1 }, 0, 0.24, false)
  assert.equal(p.pos.y, 1)
  assert.ok(p.pos.z >= 4.28)
})
test('Gravity, jumping, respawn and floor selection under plants', () => {
  const w = world()
  w.ids[25 + 22] = 5
  assert.deepEqual(spawnPoint(w), w.spawn)
  const p = player(w)
  p.move({ ...rest, jump: true }, 0, 0.35, false)
  assert.ok(p.pos.y > 2)
  p.move(rest, 0, 0.6, false)
  assert.equal(p.pos.y, 1)
  p.move({ ...rest, forward: -1 }, 0, 0.65, false)
  assert.ok(p.pos.z > w.length + 2)
  assert.equal(p.pos.y, 0)
  p.move({ ...rest, jump: true, forward: 1 }, 0, 0.85, false)
  assert.ok(p.pos.z < w.length)
  assert.equal(p.pos.y, 1)
  p.reset()
  assert.deepEqual(p.pos, w.spawn)
})
test('Head-relative movement normalizes diagonal speed', () => {
  const p = player(world())
  p.move({ ...rest, forward: 1, right: 1 }, -Math.PI / 2, 1, true)
  assert.ok(Math.abs(Math.hypot(p.pos.x - 2.5, p.pos.z - 4.5) - 6) < 1e-6)
  assert.ok(p.pos.x > 2.5 && p.pos.z > 4.5)
})
test('WebXR thumbstick deadzone, handedness, trigger and grip mapping', () => {
  const pad = controllerInput([
    { handedness: 'right', gamepad: { axes: [0, 0, 0.08, 1], buttons: [{ pressed: true }] } },
    { handedness: 'left', gamepad: { axes: [0, -1], buttons: [{ pressed: true }, { pressed: true }] } },
  ])
  assert.equal(pad.turn, 0)
  assert.equal(pad.lift, -1)
  assert.equal(pad.forward, 1)
  assert.ok(pad.toggle && pad.jump && pad.reset)
})

test('Walk uses the visible base above empty padding, while flight can pass below it', () => {
  const w = world()
  w.ids.fill(0)
  w.ids.fill(1, 50, 75)
  const p = player({ ...w, spawn: spawnPoint(w) }, 2)
  p.move({ ...rest, forward: -1 }, 0, 1, false)
  assert.equal(p.pos.y, 2)
  p.move({ ...rest, lift: -1 }, 0, 1, true)
  assert.ok(p.pos.y < 0)
  p.land()
  assert.equal(p.pos.y, 2)
  assert.ok(p.pos.z > w.length)
})

test('Water-only builds do not trap the visitor in a respawn loop', () => {
  const w = world()
  w.palette[1] = 'water'
  const p = player({ ...w, spawn: spawnPoint(w) })
  p.move({ ...rest, forward: 1 }, 0, 0.5, false)
  assert.equal(p.pos.y, 0)
  assert.ok(p.pos.z < 3)
})
