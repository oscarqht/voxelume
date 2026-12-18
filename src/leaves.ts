import * as T from 'three'
import { block, pigment } from './blocks.ts'
import type { Schematic } from './schematic.ts'

type Source = { x: number; y: number; z: number; floor: number; color: T.Color }

export function fallingLeaves({ width, height, length, palette, ids }: Schematic) {
  const colors = palette.map(state => block(state).leaves ? new T.Color('#' + pigment(state.split('[')[0])) : null)
  if (!colors.some(Boolean)) return
  const sources: Source[] = []
  const layer = width * length
  let seen = 0
  // Walk columns upwards to find exposed undersides and the surface below each one.
  for (let column = 0; column < layer; column++) {
    let floor = 0
    for (let y = 0; y < height; y++) {
      const id = ids[column + y * layer]
      if (!id) continue
      const color = colors[id]
      if (color && y - floor >= 2) {
        // Reservoir sampling keeps even distant trees represented in large forests.
        const slot = seen < 2048 ? seen : Math.floor(Math.random() * (seen + 1))
        seen++
        if (slot < 2048) sources[slot] = { x: column % width, z: Math.floor(column / width), y, floor, color }
      }
      floor = y + 1
    }
  }
  if (!seen) return
  const count = Math.min(128, Math.ceil(Math.sqrt(seen) * 1.6))
  const geometry = new T.BoxGeometry(1, .14, .72)
  const tint = new T.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('color', tint)
  const material = new T.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false })
  const mesh = new T.InstancedMesh(geometry, material, count)
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.frustumCulled = false
  const pose = new T.Object3D()
  const particles = Array.from({ length: count }, () => ({
    age: 0, speed: 0, phase: 0, spin: 0, size: 0, x: 0, z: 0, source: sources[0],
  }))
  function release(p: typeof particles[number], initial: boolean) {
    const s = p.source = sources[Math.floor(Math.random() * sources.length)]
    p.speed = .65 + Math.random() * .55
    p.age = initial ? Math.random() * (s.y - s.floor) / p.speed : -Math.random() * 1.4
    p.phase = Math.random() * Math.PI * 2
    p.spin = (Math.random() < .5 ? -1 : 1) * (.9 + Math.random() * 1.6)
    p.size = .14 + Math.random() * .1
    p.x = s.x + .2 + Math.random() * .6
    p.z = s.z + .2 + Math.random() * .6
  }
  function update(dt: number) {
    let active = 0
    for (const p of particles) {
      const t = p.age += dt
      if (t < 0) continue
      const { y, floor, color } = p.source
      const drop = t * p.speed
      const remaining = y - floor - drop
      if (remaining <= 0) {
        release(p, false)
        continue
      }
      const wave = p.phase + t * 2.3
      const sway = Math.min(1, t) * .36
      pose.position.set(p.x + sway * Math.sin(wave) + .12 * t * Math.cos(p.phase) - width / 2,
        y - drop - height / 2, p.z + sway * Math.cos(wave * .73) - length / 2)
      pose.rotation.set(.65 * Math.sin(wave * 2), p.phase + p.spin * t, .55 * Math.cos(wave))
      pose.scale.setScalar(p.size)
      pose.updateMatrix()
      mesh.setMatrixAt(active, pose.matrix)
      tint.setXYZW(active++, color.r, color.g, color.b, Math.min(1, drop * 4, remaining * 1.5))
    }
    mesh.count = active
    mesh.instanceMatrix.needsUpdate = tint.needsUpdate = true
  }
  for (const p of particles) release(p, true)
  update(0)
  return { mesh, update, dispose() {
    mesh.removeFromParent()
    mesh.dispose()
    geometry.dispose()
    material.dispose()
  } }
}
