import { MathUtils, Quaternion, type PerspectiveCamera, type Vector3 } from 'three'

export type RotationPath = 'circle' | 'sway' | 'figure-eight'

export function rotationSize(width: number, height: number, longEdge: number) {
  const scale = longEdge / Math.max(1, width, height)
  const even = (n: number) => Math.max(2, Math.round(n * scale / 2) * 2)
  return [even(width), even(height)] as const
}

export function fitOrbitProjection(camera: PerspectiveCamera, aspect: number) {
  const projection = camera.projectionMatrix
  const original = projection.elements[5] / projection.elements[0]
  // Show more of the scene on one axis rather than stretching or cropping the click view.
  const x = Math.min(1, original / aspect), y = Math.min(1, aspect / original)
  projection.elements[0] *= x
  projection.elements[5] *= y
  projection.elements[8] *= x
  projection.elements[9] *= y
  camera.projectionMatrixInverse.copy(projection).invert()
}

export function orbitCapture(camera: PerspectiveCamera, target: Vector3, path: RotationPath) {
  const output = camera.clone(), center = target.clone()
  const start = output.position.clone().sub(center), orientation = output.quaternion.clone()
  const axis = output.up.clone().normalize(), turn = new Quaternion()
  const right = axis.clone().cross(start).normalize(), tilt = new Quaternion()
  // Near a top or bottom view, reduce vertical travel rather than crossing a pole.
  const poleClearance = Math.PI / 2 - Math.abs(Math.asin(MathUtils.clamp(start.clone().normalize().dot(axis), -1, 1)))
  const rise = Math.min(MathUtils.degToRad(12), poleClearance * .8)
  return {
    camera: output,
    frame(progress: number) {
      const phase = 2 * Math.PI * progress
      // Both oscillations pass through the click pose at the seam without
      // stopping. The second harmonic draws two lobes per lateral sweep.
      const yaw = path === 'circle' ? -phase : -MathUtils.degToRad(35) * Math.sin(phase)
      turn.setFromAxisAngle(axis, yaw)
      if (path === 'figure-eight') turn.multiply(tilt.setFromAxisAngle(right, -rise * Math.sin(2 * phase)))
      output.position.copy(start).applyQuaternion(turn).add(center)
      output.quaternion.copy(orientation).premultiply(turn)
    },
  }
}
