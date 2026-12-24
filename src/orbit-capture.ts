import { Quaternion, type PerspectiveCamera, type Vector3 } from 'three'

export const rotationFPS = 20
export const rotationFrames = 4 * rotationFPS
const maxSide = 480

export function rotationSize(width: number, height: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  const even = (n: number) => Math.max(2, Math.round(n * scale / 2) * 2)
  return [even(width), even(height)] as const
}

export function orbitCapture(camera: PerspectiveCamera, target: Vector3) {
  const output = camera.clone(), center = target.clone()
  const start = output.position.clone().sub(center), orientation = output.quaternion.clone()
  const axis = output.up.clone().normalize(), turn = new Quaternion()
  return {
    camera: output,
    frame(index: number) {
      // OrbitControls auto-rotates in this direction. Frame 0 is the exact
      // starting pose; frame N would duplicate it and is never emitted.
      turn.setFromAxisAngle(axis, -2 * Math.PI * index / rotationFrames)
      output.position.copy(start).applyQuaternion(turn).add(center)
      output.quaternion.copy(orientation).premultiply(turn)
    },
  }
}
