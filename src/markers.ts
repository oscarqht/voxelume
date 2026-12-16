import * as T from 'three'
import { facings, type PlacementGuide } from './placement.ts'

// Original voxel skin, in 32 model pixels. Its feet are the local origin and
// its face points along +Z before applying the chosen compass heading.
function playerModel() {
  const player = new T.Group()
  const cube = new T.BoxGeometry()
  function part(color: number, x: number, y: number, z: number, w: number, h: number, d: number) {
    const mesh = new T.Mesh(cube, new T.MeshLambertMaterial({ color, toneMapped: false }))
    mesh.position.set(x, y + h / 2, z)
    mesh.scale.set(w, h, d)
    player.add(mesh)
  }
  const dark = 0x252639,
    skin = 0xf3b17c,
    jacket = 0xffa322
  part(jacket, 0, 12, 0, 8, 12, 4)
  part(dark, 0, 12, 2, 1, 12, 0.2)
  part(0x137875, 0, 20, -2, 8, 4, 1)
  part(skin, 0, 24, 0, 8, 8, 8)
  part(dark, 0, 30, 0, 8.2, 2, 8.2)
  part(dark, 0, 25, -2, 8.2, 5, 4.2)
  for (const s of [-1, 1]) {
    part(0x34436a, 2 * s, 3, 0, 3.9, 9, 4)
    part(dark, 2 * s, 0, 0.25, 3.9, 3, 4.5)
    part(jacket, 6 * s, 15, 0, 4, 9, 4)
    part(skin, 6 * s, 12, 0, 4, 3, 4)
    part(0xffffff, 2 * s, 27, 4, 2, 1, 0.2)
    part(dark, 1.5 * s, 27, 4.1, 1, 1, 0.2)
  }
  return player
}

export function markers(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  const scene = new T.Scene(),
    player = playerModel()
  const light = new T.DirectionalLight(0xffffff, 2)
  light.position.set(3, 5, 2)
  scene.add(player, new T.HemisphereLight(0xffffff, 0xbac5dc, 2), light)
  const ink = '#16202e',
    mint = '#69edbf'
  const colors = ['#ff8482', '#91f0af', '#83bdff']
  function line(a: T.Vector2, b: T.Vector2, color: string, width = 1) {
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
  function arrow(a: T.Vector2, b: T.Vector2, color: string) {
    const along = b.clone().sub(a).normalize()
    const normal = new T.Vector2(-along.y, along.x)
    for (const width of [4, 2]) {
      const stroke = width === 4 ? ink : color
      line(a, b, stroke, width)
      for (const sign of [-1, 1])
        line(b, b.clone().addScaledVector(along, -6).addScaledVector(normal, sign * 4), stroke, width)
    }
  }
  const labels: { at: T.Vector2; width: number }[] = []
  function badge(at: T.Vector2, text: string, color: string) {
    const width = ctx.measureText(text).width + 16
    const original = at.clone()
    while (
      labels.some(
        (l) => Math.abs(at.y - l.at.y) < 25 && Math.abs(at.x - l.at.x) < (width + l.width) / 2 + 4,
      )
    )
      at.y -= 25
    if (at.y !== original.y) line(original, at, ink)
    labels.push({ at, width })
    ctx.fillStyle = ink
    ctx.beginPath()
    ctx.roundRect(at.x - width / 2, at.y - 11, width, 22, 6)
    ctx.fill()
    ctx.fillStyle = color
    ctx.fillText(text, at.x, at.y)
  }
  return function draw(
    renderer: T.WebGLRenderer,
    camera: T.Camera,
    model: T.Group,
    { corners, dimensions, feet }: PlacementGuide,
    heading: number,
  ) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (canvas.width !== renderer.domElement.width || canvas.height !== renderer.domElement.height) {
      canvas.width = renderer.domElement.width
      canvas.height = renderer.domElement.height
    }
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0)
    labels.length = 0
    ctx.clearRect(0, 0, w, h)
    ctx.font = '700 12px "Inter Variable", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineCap = 'round'
    function project(point: T.Vector3) {
      const p = point.clone().applyMatrix4(model.matrixWorld).project(camera)
      if (p.z < -1 || p.z > 1) return
      return new T.Vector2((1 + p.x) * w / 2, (1 - p.y) * h / 2)
    }
    // Attach rulers to the outer projected edges. Only their visual clearance
    // and label size use screen pixels; endpoints stay on block boundaries.
    const points = corners.map(project)
    dimensions.forEach((count, axis) => {
      const bit = 1 << axis
      let best = -Infinity,
        start: T.Vector2 | undefined,
        end: T.Vector2 | undefined
      for (let i = 0; i < 8; i++) {
        if (i & bit) continue
        const a = points[i],
          b = points[i | bit]
        if (!a || !b) continue
        ctx.setLineDash([4, 5])
        line(a, b, '#394a6166')
        ctx.setLineDash([])
        const score = axis === 1 ? -a.x - b.x : a.y + b.y
        if (score > best) {
          best = score
          start = a
          end = b
        }
      }
      if (!start || !end) return
      const normal = new T.Vector2(start.y - end.y, end.x - start.x).normalize()
      if (axis === 1 ? normal.x > 0 : normal.y < 0) normal.negate()
      const a = start.clone().addScaledVector(normal, 20)
      const b = end.clone().addScaledVector(normal, 20)
      line(start, a.clone().addScaledVector(normal, 5), '#364155aa')
      line(end, b.clone().addScaledVector(normal, 5), '#364155aa')
      if (a.distanceTo(b) > 10) arrow(a, b, colors[axis])
      const mid = a.clone().lerp(b, 0.5)
      if (a.distanceTo(b) < 80) mid.addScaledVector(normal, 18)
      badge(mid, `${'XYZ'[axis]} · ${count}`, colors[axis])
    })
    if (!feet) return
    const facing = facings[heading]
    // Render the reference over the finished model, even when the paste
    // would bury it. Never write it into the model, shadow pass or PNG.
    player.position.copy(feet).applyMatrix4(model.matrixWorld)
    player.scale.setScalar((1.8 / 32) * model.scale.x)
    player.rotation.y = Math.atan2(facing.x, facing.z)
    renderer.autoClear = false
    renderer.clearDepth()
    renderer.render(scene, camera)
    renderer.autoClear = true
    const base = project(feet),
      head = project(feet.clone().add(new T.Vector3(0, 1.8, 0)))
    const ahead = project(feet.clone().add(new T.Vector3(facing.x, 0, facing.z)))
    if (!base || !head) return
    const tag = new T.Vector2(head.x, Math.min(head.y - 25, base.y - 50))
    line(head, tag, ink, 2)
    badge(tag, `You · ${facing.name}`, mint)
    if (ahead && ahead.distanceTo(base) > 0.01) {
      const direction = ahead.sub(base).normalize()
      arrow(base, base.clone().addScaledVector(direction, 31), mint)
    }
    ctx.beginPath()
    ctx.arc(base.x, base.y, 2.5, 0, 2 * Math.PI)
    ctx.fillStyle = mint
    ctx.fill()
    ctx.strokeStyle = ink
    ctx.lineWidth = 2
    ctx.stroke()
  }
}
