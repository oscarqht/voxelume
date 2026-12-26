import type { exploration } from './explore.ts'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export function bindExploration(stage: HTMLCanvasElement, explore: ReturnType<typeof exploration>) {
  const { input } = explore
  const active = () => explore.mode !== 'orbit' && !explore.presenting
  const keys = new Set<string>()
  const toggleFlight = () => explore.setMode(explore.mode === 'walk' ? 'fly' : 'walk')
  const doubleTapMs = 300
  const movementKeys = ['KeyW', 'KeyA', 'KeyS', 'KeyD']
  const taps = new Map<string, number>()
  const boosted = new Set<string>()
  let lastSpace = -Infinity
  function clearTaps() {
    taps.clear()
    boosted.clear()
    lastSpace = -Infinity
  }
  const stick = el('stick'),
    knob = stick.firstElementChild as HTMLElement
  let stickX = 0,
    stickY = 0,
    stickID = -1,
    lookID = -1,
    x = 0,
    y = 0
  const down = (key: string) => Number(keys.has(key))
  function sync() {
    input.right = stickX + down('KeyD') - down('KeyA')
    input.forward = stickY + down('KeyW') - down('KeyS')
    const shift = keys.has('ShiftLeft') || keys.has('ShiftRight')
    input.boost = boosted.size > 0
    input.fast = explore.mode === 'walk' && shift
    input.lift =
      Math.max(down('Space'), down('KeyE'), down('up')) -
      Math.max(down('KeyQ'), down('down'), Number(explore.mode === 'fly' && shift))
  }
  function clear() {
    clearTaps()
    keys.clear()
    input.jump = false
    stickX = stickY = 0
    stickID = lookID = -1
    knob.style.transform = ''
    sync()
  }
  window.addEventListener('blur', clear)
  document.addEventListener('visibilitychange', clear)
  document.addEventListener('focusin', (e) => {
    if ((e.target as Element).closest('dialog')) clear()
  })
  document.addEventListener('keydown', (e) => {
    if (
      !active() ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      document.querySelector('dialog[open]') ||
      e.target instanceof HTMLInputElement
    )
      return
    if (e.code === 'Escape') {
      if (document.pointerLockElement === stage) document.exitPointerLock()
      return
    }
    if (e.code === 'KeyF' && !e.repeat) toggleFlight()
    if (e.code === 'KeyR' && !e.repeat) explore.reset()
    if (
      ![...movementKeys, 'KeyQ', 'KeyE', 'Space', 'ShiftLeft', 'ShiftRight'].includes(
        e.code,
      )
    )
      return
    e.preventDefault()
    if (e.repeat || keys.has(e.code)) return
    if (movementKeys.includes(e.code)) {
      if (e.timeStamp - (taps.get(e.code) ?? -Infinity) <= doubleTapMs) {
        boosted.add(e.code)
        taps.delete(e.code)
      } else taps.set(e.code, e.timeStamp)
    }
    if (e.code === 'Space') {
      if (e.timeStamp - lastSpace <= doubleTapMs) toggleFlight()
      else {
        lastSpace = e.timeStamp
        input.jump = explore.mode === 'walk'
      }
    }
    keys.add(e.code)
    sync()
  })
  document.addEventListener('keyup', (e) => {
    boosted.delete(e.code)
    keys.delete(e.code)
    sync()
  })
  stage.addEventListener('pointerdown', (e) => {
    if (!active() || lookID !== -1 || document.pointerLockElement) return
    stage.setPointerCapture(e.pointerId)
    lookID = e.pointerId
    x = e.clientX
    y = e.clientY
  })
  stage.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookID || !active()) return
    const k = e.pointerType === 'touch' ? 0.005 : 0.0035
    explore.look((e.clientX - x) * k, (e.clientY - y) * k)
    x = e.clientX
    y = e.clientY
  })
  stage.addEventListener('lostpointercapture', (e) => {
    if (e.pointerId === lookID) lookID = -1
  })
  document.addEventListener('mousemove', (e) => {
    if (active() && document.pointerLockElement === stage)
      explore.look(e.movementX * 0.0025, e.movementY * 0.0025)
  })
  const lock = el('lock')
  const lookTip = el('look-tip')
  let lockPending = false
  let lockDenied = false
  function updateMouseHint() {
    const locked = document.pointerLockElement === stage
    lock.hidden = locked || !stage.requestPointerLock
    lookTip.textContent = locked
      ? 'Mouse locked · Esc to release'
      : lockDenied
        ? 'Mouse lock unavailable · drag to look'
        : 'Drag to look'
  }
  function lockFailed() {
    if (!lockPending) return
    lockPending = false
    lockDenied = active()
    updateMouseHint()
  }
  async function requestMouse() {
    if (!active() || lockPending || document.pointerLockElement === stage) return
    if (!stage.requestPointerLock) {
      lockDenied = true
      updateMouseHint()
      return
    }
    lockPending = true
    try {
      await stage.requestPointerLock()
    } catch {
      lockFailed()
    }
  }
  lock.onclick = requestMouse
  document.addEventListener('pointerlockerror', lockFailed)
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === stage
    if (locked) {
      lockPending = lockDenied = false
      if (!active()) document.exitPointerLock()
    } else clear()
    updateMouseHint()
  })
  updateMouseHint()
  function steer(e: PointerEvent) {
    if (e.pointerId !== stickID) return
    const rect = stick.getBoundingClientRect()
    const dx = e.clientX - rect.x - rect.width / 2,
      dy = e.clientY - rect.y - rect.height / 2
    const scale = Math.max(34, Math.hypot(dx, dy))
    stickX = dx / scale
    stickY = -dy / scale
    knob.style.transform = `translate(${stickX * 34}px,${-stickY * 34}px)`
    sync()
  }
  stick.onpointerdown = (e) => {
    if (stickID !== -1) return
    stick.setPointerCapture(e.pointerId)
    stickID = e.pointerId
    steer(e)
  }
  stick.onpointermove = steer
  stick.onlostpointercapture = (e) => {
    if (e.pointerId !== stickID) return
    stickID = -1
    stickX = stickY = 0
    knob.style.transform = ''
    sync()
  }
  for (const id of ['up', 'down']) {
    const button = el(id)
    button.onpointerdown = (e) => {
      button.setPointerCapture(e.pointerId)
      keys.add(id)
      sync()
      if (id === 'up') input.jump = true
    }
    button.onlostpointercapture = () => {
      keys.delete(id)
      sync()
    }
  }
  for (const mode of ['walk', 'fly'] as const) {
    el(mode).onclick = (e) => {
      explore.setMode(mode)
      const pointer = e instanceof PointerEvent ? e.pointerType : ''
      if (e.isTrusted && (pointer === 'mouse' || (!pointer && matchMedia('(any-pointer: fine)').matches)))
        void requestMouse()
    }
  }
  el('overview').onclick = () => explore.setMode('orbit')
  el('respawn').onclick = explore.reset
  el('pov-full').onclick = () => el('fullscreen').click()
  const coords = el('coords')
  function displayPosition() {
    const { x, y, z } = explore.pos
    const text = `${x.toFixed(1)}  /  ${y.toFixed(1)}  /  ${z.toFixed(1)}`
    if (text !== coords.textContent) coords.textContent = text
  }
  let clock: number
  const vr = el('vr'),
    dialog = el<HTMLDialogElement>('vr-info'),
    start = el<HTMLButtonElement>('start-vr'),
    message = el('vr-status')
  stage.addEventListener('modechange', () => {
    const { mode, presenting } = explore,
      fly = mode === 'fly'
    if (!active() || !document.body.classList.contains('exploring')) clear()
    else {
      clearTaps()
      input.jump = false
      sync()
    }
    if (!active()) {
      lockDenied = false
      if (document.pointerLockElement === stage) document.exitPointerLock()
    }
    updateMouseHint()
    document.body.classList.toggle('exploring', mode !== 'orbit')
    el('pov').hidden = !active()
    el('walk').ariaPressed = String(mode === 'walk')
    el('fly').ariaPressed = String(fly)
    el('vertical').textContent = fly ? 'Space / Shift  up / down' : 'Space  jump'
    el('down').hidden = !fly
    el('up').ariaLabel = fly ? 'Ascend' : 'Jump'
    el('up').querySelector('span')!.textContent = fly ? 'Up' : 'Jump'
    for (const id of ['walk', 'fly', 'overview', 'import', 'file', 'save'])
      el<HTMLButtonElement>(id).disabled = presenting
    vr.ariaLabel = presenting ? 'Exit VR' : 'Enter VR'
    vr.querySelector('span')!.textContent = presenting ? 'Exit VR' : 'VR'
    clearInterval(clock)
    if (mode !== 'orbit') {
      displayPosition()
      clock = window.setInterval(displayPosition, 100)
    }
  })
  async function checkVR() {
    let ready = false
    try {
      ready = !!(await navigator.xr?.isSessionSupported('immersive-vr'))
    } catch {
      /* Browser policy can deny capability checks. */
    }
    start.hidden = !ready
    vr.classList.toggle('ready', ready)
    message.textContent = ready
      ? 'Headset detected. Use two tracked controllers to walk and fly.'
      : 'No immersive headset detected. Open this site over HTTPS in a WebXR headset browser, or connect a compatible headset. Walk and Fly work without VR.'
  }
  vr.onclick = () => {
    if (explore.presenting) {
      void explore.exitVR()
      return
    }
    dialog.showModal()
    void checkVR()
  }
  el('close-vr').onclick = () => dialog.close()
  start.onclick = async () => {
    start.disabled = true
    try {
      await explore.enterVR()
      dialog.close()
    } catch {
      message.textContent =
        'Could not start VR. Check headset access, floor tracking and browser permissions, then try again.'
    } finally {
      start.disabled = false
    }
  }
  navigator.xr?.addEventListener('devicechange', checkVR)
  void checkVR()
}
