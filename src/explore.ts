import { Euler, Quaternion, Group, PerspectiveCamera, Vector3, type WebGLRenderer } from 'three'
import { eyes, player, type Motion, type Mode, type World } from './movement.ts'
const up = new Vector3(0, 1, 0)

const deadzone = (v = 0) => Math.sign(v) * Math.max(0, (Math.abs(v) - 0.16) / 0.84)
export function controllerInput(sources: Iterable<XRInputSource>) {
  let right = 0,
    forward = 0,
    turn = 0,
    lift = 0,
    toggle = false,
    jump = false,
    reset = false
  for (const source of sources) {
    const pad = source.gamepad
    if (!pad) continue
    const i = pad.axes.length >= 4 ? 2 : 0
    const x = deadzone(pad.axes[i]),
      y = -deadzone(pad.axes[i + 1])
    if (source.handedness === 'right') {
      turn = x
      lift = y
      toggle = !!pad.buttons[0]?.pressed
    } else {
      right = x
      forward = y
      jump = !!pad.buttons[0]?.pressed
      reset = !!pad.buttons[1]?.pressed
    }
  }
  return { right, forward, turn, lift, toggle, jump, reset, fast: false }
}

export function exploration(
  renderer: WebGLRenderer,
  orbit: PerspectiveCamera,
  orbitScale: () => number,
  onChange: () => void,
) {
  const rig = new Group(),
    camera = new PerspectiveCamera(76, 1, 0.035, 5000)
  rig.add(camera)
  const orientationQ = new Quaternion(),
    origin = new Vector3(),
    head = new Vector3(),
    previousHead = new Vector3(),
    rotation = new Euler(0, 0, 0, 'YXZ')
  let body: ReturnType<typeof player>,
    mode: Mode = 'orbit',
    yaw = 0,
    pitch = 0,
    initialPitch = 0
  let previous = controllerInput([]),
    snapped = false,
    tracked = false,
    headYaw = 0
  const input: Motion = { right: 0, forward: 0, lift: 0, jump: false, fast: false }
  let entering = false
  function reset() {
    entering = false
    camera.clearViewOffset()
    camera.fov = 76
    camera.updateProjectionMatrix()
    body.reset()
    yaw = 0
    pitch = initialPitch
    tracked = false
  }
  function setMode(next: Mode) {
    if (mode === next) return
    if (mode === 'orbit') {
      if (renderer.xr.isPresenting) reset()
      else {
        // Orbit renders a scaled, centred model. Physics uses unscaled feet coordinates.
        const feet = orbit.getWorldPosition(new Vector3()).divideScalar(orbitScale()).add(origin)
        feet.y -= eyes
        body.place(feet)
        const direction = orbit.getWorldDirection(new Vector3())
        yaw = Math.atan2(-direction.x, -direction.z)
        pitch = Math.atan2(direction.y, Math.hypot(direction.x, direction.z))
        camera.fov = orbit.fov
        camera.view = orbit.view && { ...orbit.view }
        camera.updateProjectionMatrix()
        entering = true
      }
    } else if (next === 'walk') body.land()
    mode = next
    onChange()
  }
  function load(world: World, center: Vector3, size: Vector3) {
    origin.set(world.width / 2, world.height / 2, world.length / 2).add(center)
    // Use the visible base, not file padding or the shadow mesh's render offset.
    body = player(world, origin.y - size.y / 2)
    initialPitch = Math.max(
      -1.28,
      Math.min(
        0.35,
        Math.atan2(origin.y - world.spawn.y - eyes, Math.max(0.6, world.spawn.z - origin.z)),
      ),
    )
    camera.far = Math.max(5000, size.length() * 2)
    camera.updateProjectionMatrix()
  }
  function look(dx: number, dy: number) {
    yaw -= dx
    pitch = Math.max(-1.55, Math.min(1.55, pitch - dy))
  }
  function update(dt: number, frame?: XRFrame) {
    if (mode === 'orbit') return false
    const { pos } = body
    const ref = renderer.xr.getReferenceSpace()
    if (frame && ref) {
      const pose = frame.getViewerPose(ref)
      if (!pose) return false
      const { position, orientation } = pose.transform
      rotation.setFromQuaternion(
        orientationQ.set(orientation.x, orientation.y, orientation.z, orientation.w),
        'YXZ',
      )
      head.set(position.x, 0, position.z)
      if (!tracked) {
        yaw -= rotation.y
        tracked = true
      } else {
        // Apply physical movement in room space once. Snap turns pivot about
        // the tracked head, not the centre of the user's play area.
        const delta = previousHead.subVectors(head, previousHead).applyAxisAngle(up, yaw)
        if (mode === 'fly') {
          pos.x += delta.x
          pos.z += delta.z
        } else body.walk(delta.x, delta.z)
      }
      previousHead.copy(head)
      const pad = controllerInput(
        frame.session.visibilityState === 'visible' ? frame.session.inputSources : [],
      )
      if (pad.toggle && !previous.toggle) setMode(mode === 'fly' ? 'walk' : 'fly')
      if (pad.reset && !previous.reset) {
        reset()
        yaw = -rotation.y
        tracked = true
      }
      if (Math.abs(pad.turn) < 0.35) snapped = false
      if (!snapped && Math.abs(pad.turn) > 0.72) {
        yaw -= (Math.sign(pad.turn) * Math.PI) / 6
        snapped = true
      }
      headYaw = rotation.y
      body.move({ ...pad, jump: pad.jump && !previous.jump }, yaw + headYaw, dt, mode === 'fly', true)
      previous = pad
      rig.rotation.y = yaw
      rig.position.set(pos.x, pos.y, pos.z).sub(origin).sub(head.applyAxisAngle(up, yaw))
      return true
    }
    // Render the exact Orbit frame before gravity and ease back to the POV lens.
    const changingLens = camera.fov !== 76
    const first = entering
    entering = false
    if (!first) {
      body.move(input, yaw, dt, mode === 'fly')
      input.jump = false
      if (changingLens) {
        const blend = 1 - Math.exp(-10 * dt)
        camera.fov += (76 - camera.fov) * blend
        if (camera.view?.enabled) {
          camera.view.offsetX *= 1 - blend
          camera.view.offsetY *= 1 - blend
        }
        if (Math.abs(camera.fov - 76) < 0.01) {
          camera.fov = 76
          camera.clearViewOffset()
        }
        camera.updateProjectionMatrix()
      }
    }
    const changed =
      first ||
      changingLens ||
      rig.position.x !== pos.x - origin.x ||
      rig.position.y !== pos.y - origin.y ||
      rig.position.z !== pos.z - origin.z ||
      rig.rotation.y !== yaw ||
      camera.rotation.x !== pitch
    rig.position.set(pos.x, pos.y, pos.z).sub(origin)
    rig.rotation.y = yaw
    camera.position.set(0, eyes, 0)
    camera.rotation.set(pitch, 0, 0, 'YXZ')
    return changed
  }
  renderer.xr.enabled = true
  renderer.xr.addEventListener('sessionstart', () => {
    tracked = false
    previous = controllerInput([])
    snapped = false
    if (mode === 'orbit') setMode('walk')
    else onChange()
  })
  renderer.xr.addEventListener('sessionend', () => {
    if (tracked) yaw += headYaw
    tracked = false
    camera.clearViewOffset()
    camera.fov = 76
    camera.updateProjectionMatrix()
    onChange()
  })
  async function enterVR() {
    const session = await navigator.xr!.requestSession('immersive-vr', {
      requiredFeatures: ['local-floor'],
    })
    try {
      await renderer.xr.setSession(session)
    } catch (e) {
      await session.end()
      throw e
    }
  }
  return {
    rig,
    camera,
    input,
    setMode,
    look,
    update,
    load,
    reset,
    enterVR,
    get mode() {
      return mode
    },
    get presenting() {
      return renderer.xr.isPresenting
    },
    get overrides() { return body.overrides },
    get pos() {
      return body.pos
    },
    exitVR: () => renderer.xr.getSession()?.end(),
  }
}
