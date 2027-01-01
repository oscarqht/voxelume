import { Matrix4, PerspectiveCamera, Quaternion, type Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

const aim = new Matrix4()

export class OrbitCamera extends PerspectiveCamera {
  anchor?: Vector3
  private readonly aimOffset = new Quaternion()

  aimAtAnchor(anchor?: Vector3) {
    this.anchor = anchor
    // Carry the current view as an offset from OrbitControls' look-at frame.
    // This lets the target move to the picked surface without a camera jump.
    if (anchor) this.aimOffset.setFromRotationMatrix(aim.lookAt(this.position, anchor, this.up))
      .invert().multiply(this.quaternion)
    else this.aimOffset.identity()
  }

  override lookAt(target: Vector3): void
  override lookAt(x: number, y: number, z: number): void
  override lookAt(target: Vector3 | number, y?: number, z?: number) {
    if (typeof target === 'number') super.lookAt(target, y!, z!)
    else super.lookAt(target)
    if (this.anchor) this.quaternion.multiply(this.aimOffset)
    this.updateMatrixWorld()
  }
}

export class AnchoredOrbitControls extends OrbitControls {
  declare object: OrbitCamera

  override update(dt?: number | null) {
    const changed = super.update(dt)
    const anchor = this.object.anchor
    if (anchor && !this.target.equals(anchor)) {
      // Pan translates both eye and target. Keep the resulting view, but
      // rebase the next rotation (and export) onto the same surface point.
      this.object.aimAtAnchor(anchor)
      this.target.copy(anchor)
    }
    return changed
  }
}

export function orbitTap(canvas: HTMLCanvasElement, allowed: (e: PointerEvent) => boolean,
  select: (x: number, y: number) => void) {
  const doc = canvas.ownerDocument
  let start: PointerEvent | undefined
  const cancel = () => { start = undefined }
  const moved = (e: PointerEvent, down: PointerEvent) =>
    Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 5
  const eligible = (e: PointerEvent) => e.isPrimary && e.button === 0 &&
    (e.pointerType === 'mouse' || e.pointerType === 'touch') &&
    !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && allowed(e)
  doc.addEventListener('pointerdown', e => {
    start = !start && e.target === canvas && eligible(e) ? e : undefined
  }, true)
  doc.addEventListener('pointermove', e => {
    if (start?.pointerId === e.pointerId && (moved(e, start) || e.buttons !== 1)) cancel()
  }, true)
  doc.addEventListener('pointerup', e => {
    if (start?.pointerId !== e.pointerId) return
    const down = start
    cancel()
    if (eligible(e) && !moved(e, down) && doc.elementFromPoint(e.clientX, e.clientY) === canvas)
      select(e.clientX, e.clientY)
  }, true)
  doc.addEventListener('pointercancel', cancel, true)
  doc.addEventListener('wheel', cancel, { capture: true, passive: true })
  canvas.addEventListener('lostpointercapture', cancel)
  canvas.addEventListener('contextmenu', cancel)
  canvas.addEventListener('modechange', cancel)
  doc.defaultView?.addEventListener('blur', cancel)
  return cancel
}
