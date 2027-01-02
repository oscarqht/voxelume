import { Matrix4, PerspectiveCamera, Quaternion, type Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

const aim = new Matrix4()

export class OrbitCamera extends PerspectiveCamera {
  anchor?: Vector3
  private readonly aimOffset = new Quaternion()

  aimAtAnchor(anchor?: Vector3) {
    this.anchor = anchor
    // Carry the current view as an offset from OrbitControls' look-at frame.
    // This keeps the camera heading while changing the center of rotation.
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

export function orbitDoubleTap(canvas: HTMLCanvasElement, allowed: (e: PointerEvent) => boolean,
  select: (x: number, y: number) => void, activate?: (x: number, y: number) => boolean) {
  const doc = canvas.ownerDocument
  let start: PointerEvent | undefined, previous: PointerEvent | undefined
  const cancel = () => { start = previous = undefined }
  const distance = (a: PointerEvent, b: PointerEvent) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
  const eligible = (e: PointerEvent) => e.isPrimary && e.button === 0 &&
    (e.pointerType === 'mouse' || e.pointerType === 'touch') &&
    !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && allowed(e)
  doc.addEventListener('pointerdown', e => {
    if (start || e.target !== canvas || !eligible(e)) cancel()
    else start = e
  }, true)
  doc.addEventListener('pointermove', e => {
    if (start?.pointerId === e.pointerId && (distance(e, start) > 5 || e.buttons !== 1)) cancel()
  }, true)
  doc.addEventListener('pointerup', e => {
    if (start?.pointerId !== e.pointerId) return
    const down = start
    start = undefined
    if (!eligible(e) || distance(e, down) > 5 || doc.elementFromPoint(e.clientX, e.clientY) !== canvas) {
      cancel()
      return
    }
    if (activate?.(e.clientX, e.clientY)) return cancel()
    const touch = e.pointerType === 'touch'
    if (previous?.pointerType === e.pointerType && e.timeStamp - previous.timeStamp <= (touch ? 350 : 500) &&
        distance(e, previous) <= (touch ? 24 : 5)) {
      cancel()
      select(e.clientX, e.clientY)
    } else previous = e
  }, true)
  doc.addEventListener('pointercancel', cancel, true)
  doc.addEventListener('wheel', cancel, { capture: true, passive: true })
  canvas.addEventListener('lostpointercapture', e => { if (start?.pointerId === e.pointerId) cancel() })
  canvas.addEventListener('contextmenu', cancel)
  canvas.addEventListener('modechange', cancel)
  doc.defaultView?.addEventListener('blur', cancel)
  return cancel
}
