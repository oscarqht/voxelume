import { bindAppearance, type Appearance } from './appearance.ts'
import { editCreatures } from './schematic.ts'
import type { Plan } from './generation.ts'
import { bindGenerator } from './generator-panel.ts'
import './style.css'
import { bindExploration } from './inputs.ts'
import { createLoader } from './loader.ts'
import {
  Footprints,
  Navigation,
  MousePointer2,
  ArrowUp,
  ArrowDown,
  createIcons,
  Box,
  Boxes,
  ChevronDown,
  Upload,
  Camera,
  CircleHelp,
  SlidersHorizontal,
  RotateCcw,
  Sun,
  SunMedium,
  Eclipse,
  Layers,
  Sparkles,
  Orbit,
  Hand,
  Minus,
  Plus,
  Scan,
  Maximize,
  Rotate3d,
  X,
  PanelRightClose,
  Download,
  FileBox,
  FolderOpen,
  Scaling,
  Ruler,
} from 'lucide'
import { MOUSE, TOUCH, Vector3 } from 'three'
import { emptyGuide, facings, placementGuide, relativeBounds, type PlacementGuide } from './placement.ts'
import { exportPanel } from './export-panel.ts'
import { readPack } from './pack.ts'
import { viewer } from './viewer.ts'

createIcons({
  icons: {
    Footprints,
    Navigation,
    MousePointer2,
    ArrowUp,
    ArrowDown,
    Box,
    Boxes,
    ChevronDown,
    Upload,
    Camera,
    CircleHelp,
    SlidersHorizontal,
    RotateCcw,
    Sun,
    SunMedium,
    Eclipse,
    Layers,
    Sparkles,
    Orbit,
    Hand,
    Minus,
    Plus,
    Scan,
    Maximize,
    Rotate3d,
    X,
    PanelRightClose,
    Download,
    FileBox,
    FolderOpen,
    Scaling,
    Ruler,
  },
})
const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!
const buttons = (selector: string) => [...document.querySelectorAll<HTMLButtonElement>(selector)]
const stage = $<HTMLCanvasElement>('#stage'),
  msg = $('#status'),
  picker = $<HTMLInputElement>('#picker')
const info = $<HTMLDialogElement>('dialog')
$('#close').onclick = () => info.close()
let timer: number
function status(text: string, temporary = false) {
  clearTimeout(timer)
  msg.hidden = !text
  msg.textContent = text
  if (temporary) timer = window.setTimeout(() => (msg.hidden = true), 5000)
}
const app = (() => {
  try {
    return viewer(stage, $<HTMLCanvasElement>('#measurements'))
  } catch (error) {
    status('The renderer could not start. Enable WebGL 2 and hardware acceleration, then reload.')
    throw error
  }
})()
const { controls, explore } = app
const packFile = $<HTMLInputElement>('#pack-file')
const packOpen = $<HTMLButtonElement>('#pack-open')
const packReset = $<HTMLButtonElement>('#pack-reset')
const packStatus = $('#pack-status'), packError = $('#pack-error')
let appearance: ReturnType<typeof bindAppearance> | undefined
let packRevision = 0
function builtIn() {
  packRevision++
  packStatus.textContent = 'Built-in · 16 × 16 pixels'
  packReset.hidden = packError.hidden = true
}
packReset.onclick = () => {
  app.textures(new Map())
  builtIn()
  appearance?.change(null)
}
packOpen.onclick = () => packFile.click()
packFile.onchange = async () => {
  const file = packFile.files?.[0]
  if (!file) return
  packFile.value = ''
  await applyPack(file, false)
}
async function applyPack(file: File, restoring: boolean) {
  const revision = ++packRevision
  const keys = app.tiles
  packError.hidden = true
  packReset.disabled = packOpen.disabled = true
  packOpen.textContent = 'Reading ZIP…'
  try {
    const pack = await readPack(file, keys)
    if (app.tiles !== keys || revision !== packRevision) return
    app.textures(pack)
    packStatus.textContent = `${file.name} · ${pack.size} replaced, others use built-in`
    packReset.hidden = false
    if (!restoring) appearance?.change(file)
  } catch (error) {
    if (app.tiles !== keys || revision !== packRevision) return
    if (restoring) {
      packStatus.textContent = `${file.name} · Using built-in textures for this version`
      packReset.hidden = false
    }
    packError.textContent = error instanceof Error ? error.message : 'Cannot open this ZIP.'
    packError.hidden = false
  } finally {
    packReset.disabled = packOpen.disabled = false
    packOpen.textContent = 'Import Java ZIP'
  }
}
const mobile = matchMedia('(max-width:740px)')
const panel = $('aside')
const chat = $('#ai-panel')
const placement = $<HTMLButtonElement>('#placement')
const details = $('#placement-info')
const facing = $<HTMLSelectElement>('#facing')
for (const { name, axis } of facings) facing.add(new Option(`${name} (${axis})`))
function resize() {
  chat.style.setProperty('--placement-height', `${details.hidden ? 0 : details.offsetHeight + 10}px`)
  app.resize(
    panel.hidden || mobile.matches ? 0 : panel.offsetWidth + 24,
    details.hidden ? 0 : details.offsetTop + details.offsetHeight,
    details.offsetLeft + details.offsetWidth,
    mobile.matches || !chat.offsetWidth ? 0 : chat.offsetWidth + 24,
  )
}
placement.onclick = () => {
  spin(false)
  details.hidden = !details.hidden
  placement.ariaPressed = String(!details.hidden)
  resize()
  app.fit()
}
function describePlacement({ ranges, dimensions, warning }: PlacementGuide) {
  $('#size').textContent = dimensions.join(' × ')
  const signed = (n: number) => (n > 0 ? '+' : '') + n
  $('#range-title').textContent = ranges
    ? 'Occupied bounds from your feet'
    : 'Occupied size in blocks'
  facing.disabled = !ranges
  const updateFacing = () => {
    $('#relative').textContent = relativeBounds(ranges, facing.selectedIndex)
    app.face(facing.selectedIndex)
  }
  facing.onchange = updateFacing
  updateFacing()
  document.querySelectorAll('#ranges > span > span').forEach((el, i) => {
    el.textContent = ranges ? ranges[i].map(signed).join(' … ') : String(dimensions[i])
  })
  $('#placement-warning').textContent = warning
  $('#placement-warning').hidden = !warning
  placement.disabled = !dimensions[0]
  resize()
}
function showPanel(show: boolean) {
  panel.hidden = !show
  $('#expand').hidden = show
  resize()
}
const savedViewer = !$('#ai-toggle').hidden && location.protocol !== 'file:' &&
  Boolean(new URLSearchParams(location.search).get('model'))
showPanel(!mobile.matches && !savedViewer)
mobile.onchange = () => {
  if (!savedViewer) showPanel(!mobile.matches && controls.enabled)
  else if (mobile.matches) showPanel(false)
}
new ResizeObserver(resize).observe(stage)
$('#expand').onclick = () => {
  if (mobile.matches && !$('#ai').hidden) $('#ai-close').click()
  showPanel(true)
}
$('#collapse').onclick = () => showPanel(false)
stage.addEventListener('pointerdown', () => {
  if (!mobile.matches) return
  if (!panel.hidden) showPanel(false)
  if (!$('#ai').hidden) $('#ai-close').click()
})

const menus = buttons('.dropdown>button')
function menu(trigger?: HTMLButtonElement) {
  for (const el of menus) {
    const open = trigger === el && el.ariaExpanded !== 'true'
    el.ariaExpanded = String(open)
    $('#' + el.getAttribute('aria-controls')).hidden = !open
  }
}
document.addEventListener('click', (e) => menu(menus.find((el) => el.contains(e.target as Node))))
const dial = $('#dial')
let minutes = 720
function setTime(value: number) {
  minutes = (Math.round(value) + 1440) % 1440
  const time = [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':')
  $('#time').textContent = time
  $('#period').textContent = minutes < 315 || minutes >= 1155 ? 'Night' : minutes < 420 ? 'Sunrise'
    : minutes < 975 ? 'Daylight' : minutes < 1080 ? 'Golden hour' : 'Twilight'
  dial.style.setProperty('--hand', `${minutes / 4 + 180}deg`)
  dial.ariaValueNow = String(minutes)
  dial.ariaValueText = time
  app.environment(minutes)
  appearance?.change()
}
function dragTime(e: PointerEvent) {
  const r = dial.getBoundingClientRect()
  const x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2
  if (Math.hypot(x, y) > 8) setTime(Math.atan2(-x, y) * 720 / Math.PI)
}
dial.onpointerdown = e => {
  dial.setPointerCapture(e.pointerId)
  dragTime(e)
}
dial.onpointermove = e => { if (dial.hasPointerCapture(e.pointerId)) dragTime(e) }
dial.onkeydown = e => {
  const delta = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageUp: 60, PageDown: -60 }
  if (e.key in delta) {
    e.preventDefault()
    setTime(minutes + delta[e.key as keyof typeof delta] * (e.shiftKey ? 15 : 1))
  }
}
setTime(minutes)
const settings = [...document.querySelectorAll<HTMLInputElement>('aside > section input')]
for (const input of settings) {
  if (input.type === 'radio') input.style.backgroundColor = input.value
  const update = () => {
    if (input.type === 'radio') {
      if (input.checked) app.background(input.value)
      return
    }
    if (input.type === 'checkbox') return app.toggle(input.id, input.checked)
    const v = input.valueAsNumber,
      angle = input.id === 'angle'
    input.style.setProperty(
      '--value',
      (100 * (v - Number(input.min))) / (Number(input.max) - Number(input.min)) + '%',
    )
    if (input.id === 'elevation') {
      $('output[for=elevation]').textContent = 'Y ' + v
      return app.elevation(v)
    }
    $(`output[for=${input.id}]`).textContent = angle ? v + '°' : (v / 100).toFixed(2)
    if (angle) app.angle(v + 180)
    else app.exposure(v / 100)
  }
  input.oninput = () => { update(); appearance?.change() }
  update()
}
function snapshot(): Appearance {
  const values: Appearance = { minutes }
  for (const input of settings) {
    if (input.type === 'radio') {
      if (input.checked) values.background = input.value
    } else values[input.id] = input.type === 'checkbox' ? input.checked : input.valueAsNumber
  }
  return values
}
function applySettings(values: Appearance) {
  setTime(Number(values.minutes))
  for (const input of settings) {
    if (input.type === 'radio') input.checked = input.value === values.background
    else if (input.type === 'checkbox') input.checked = Boolean(values[input.id])
    else input.value = String(values[input.id])
    input.dispatchEvent(new Event('input'))
  }
}
const defaults = snapshot()
$('#reset').onclick = () => {
  applySettings(defaults)
  if (appearance) {
    if (app.texturePack.size) app.textures(new Map())
    builtIn()
    appearance.change(null)
  }
}
const statsToggle = $<HTMLButtonElement>('#stats-toggle')
statsToggle.onclick = () => {
  statsToggle.ariaExpanded = String(statsToggle.ariaExpanded !== 'true')
}
statsToggle.onblur = () => { statsToggle.ariaExpanded = 'false' }
statsToggle.onkeydown = (event) => {
  if (event.key === 'Escape') statsToggle.ariaExpanded = 'false'
}
const angles = buttons('#angles button')
function spin(on: boolean) {
  controls.autoRotate = on
  $('#spin').ariaPressed = String(on)
}
function view(i: number) {
  spin(false)
  $('#view').textContent = angles[i].textContent
  app.fit(i)
}
angles.forEach((el, i) => (el.onclick = () => view(i)))
const axes = buttons('#gizmo button')
axes.forEach((el, i) => (el.onclick = () => view([2, 3, 1][i])))
controls.addEventListener('change', () => {
  const inverse = controls.object.quaternion.clone().invert()
  axes.forEach((el, i) => {
    const p = new Vector3().setComponent(i, 1).applyQuaternion(inverse)
    const x = 34 * p.x,
      y = -34 * p.y
    el.style.setProperty('--x', x + 'px')
    el.style.setProperty('--y', y + 'px')
    el.style.setProperty('--angle', Math.atan2(y, x) + 'rad')
    el.style.setProperty('--length', Math.hypot(x, y) + 'px')
    el.style.zIndex = String(Math.round(p.z * 10) + 11)
  })
})
function pan(on: boolean) {
  controls.mouseButtons.LEFT = on ? MOUSE.PAN : MOUSE.ROTATE
  controls.touches.ONE = on ? TOUCH.PAN : TOUCH.ROTATE
  $('#pan').ariaPressed = String(on)
  $('#orbit').ariaPressed = String(!on)
  stage.style.cursor = on ? 'move' : ''
}
$('#orbit').onclick = () => pan(false)
$('#pan').onclick = () => pan(true)
$('#in').onclick = () => controls.dollyIn(0.8)
$('#out').onclick = () => controls.dollyOut(0.8)
$('#fit').onclick = () => {
  spin(false)
  app.fit()
}
const xray = $('#xray')
xray.onclick = () => {
  const enabled = xray.ariaPressed !== 'true'
  xray.ariaPressed = String(enabled)
  app.setXray(enabled)
}
$('#spin').onclick = () => spin(!controls.autoRotate)
$('#fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    status('Fullscreen is unavailable in this browser window.', true)
  }
}
document.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLElement && e.target.closest('#ai')) return
  if (e.key === '?' && !$('dialog[open]') && !$('.models-home')) info.showModal()
  if (!controls.enabled || $('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === 'Escape') {
    menu()
    if (mobile.matches) showPanel(false)
  }
  if (e.key.toLowerCase() === 'f') $('#fit').click()
  if (e.key === '+' || e.key === '=') $('#in').click()
  if (e.key === '-') $('#out').click()
})

// Update the first-person HUD before measuring the restored Orbit controls.
bindExploration(stage, explore)
let restorePanel = false,
  wasExploring = false
stage.addEventListener('modechange', () => {
  const active = explore.mode !== 'orbit'
  spin(false)
  if (active && !wasExploring) {
    restorePanel = !panel.hidden
    showPanel(false)
  } else if (!active && wasExploring) showPanel(restorePanel && !mobile.matches)
  else if (!explore.presenting && active) resize()
  wasExploring = active
})
let worker: Worker | undefined,
  request = 0
const save = $<HTMLButtonElement>('#save')
const setExportModel = exportPanel(save, () => app.texturePack, app, stage)
type Finish = (error?: string) => void
let pending: Finish | undefined
// One worker job in flight and one latest prefix; never queue a replay.
function livePreview(previous: Plan | undefined, signal: AbortSignal) {
  let loader: Worker | undefined, timer: number | undefined, latest: Plan | File | undefined
  let originalSize: number[] | undefined
  let busy = false, stopped = false, visible = false
  const statsHidden = $('.stats').hidden
  const disabled = save.disabled
  const dimensions = $('#size').textContent
  const view = $('#view').textContent
  const name = $('#name').textContent
  function schedule() {
    if (!latest || busy || timer !== undefined || stopped) return
    timer = window.setTimeout(() => {
      timer = undefined
      busy = true
      loader ??= createLoader()
      loader.onerror = stop
      const fullSize = originalSize
      const unfinished = latest instanceof File
      loader.onmessage = ({ data }) => {
        if (stopped) return
        busy = false
        if (!data.error && !explore.presenting) {
          if (!visible || !previous) {
            if (unfinished) spin(false)
            save.disabled = true
            $('#modes').hidden = true
            if (!previous) $('#view').textContent = 'Perspective'
            $('#name').textContent = unfinished ? 'Unfinished draft' : 'Live preview'
            visible = true
          }
          const guide = placementGuide(data)
          describePlacement(guide)
          app.draft(data, guide, !!previous)
          $('#count').textContent = fullSize ? 'Reduced-resolution preview' : `${data.count.toLocaleString('en-US')} blocks · Preview`
        }
        schedule()
      }
      loader.postMessage(unfinished ? latest : { plan: latest, previous })
      latest = undefined
    }, 100)
  }
  const count = $('#count').textContent
  function stop() {
    stopped = true
    clearTimeout(timer)
    loader?.terminate()
  }
  function restore() {
    stop()
    if (visible) {
      visible = false
      describePlacement(app.rollback() ?? emptyGuide)
      $('.stats').hidden = statsHidden
      save.disabled = disabled
      $('#modes').hidden = disabled
      $('#count').textContent = count
      $('#size').textContent = dimensions
      $('#view').textContent = view
      $('#name').textContent = name
    }
  }
  signal.addEventListener('abort', restore, { once: true })
  return {
    clear() {
      if (previous || visible || explore.presenting) return
      // A slow starter schematic must not repopulate the stage while we wait.
      request++
      worker?.terminate()
      status('')
      setExportModel()
      app.clearStage()
      describePlacement(emptyGuide)
      visible = true
      save.disabled = true
      $('#modes').hidden = true
      $('.stats').hidden = false
      $('#count').textContent = '0 blocks'
      $('#size').textContent = ''
      $('#name').textContent = 'New build'
    },
    update(plan: Plan | File, size?: number[]) { originalSize = size; latest = plan; schedule() },
    stop,
    restore,
    commit() {
      visible = false
      signal.removeEventListener('abort', restore)
    },
  }
}
const generator = bindGenerator(
  (open) => {
    if (open && mobile.matches) showPanel(false)
    else resize()
  },
  status,
  livePreview,
  app.currentThumbnail,
  async (file) => {
    if (!file) return app.thumbnail()
    const loader = createLoader()
    try {
      return await new Promise<string>((resolve, reject) => {
        loader.onerror = reject
        loader.onmessage = ({ data }) => {
          if (data.error) return reject(Error(data.error))
          try { resolve(app.thumbnail(data.batches)) } catch (error) { reject(error) }
        }
        loader.postMessage(file)
      })
    } finally { loader.terminate() }
  },
  (file, signal, keepRotation) =>
    new Promise<void>((resolve, reject) => {
      load(file, (error) => (error ? reject(Error(error)) : resolve()), keepRotation)
      signal.addEventListener(
        'abort',
        () => {
          if (!pending) return
          request++
          worker?.terminate()
          $('#modes').hidden = save.disabled
          status('')
          pending('Cancelled')
          pending = undefined
        },
        { once: true },
      )
    }),
)
async function load(file?: File, finish?: Finish, keepRotation = false) {
  if (explore.presenting) return finish?.('Exit VR before previewing a build.')
  if (!finish) generator.cancel()
  pending = finish
  const name = file?.name ?? 'Sakura Cottage.schem',
    current = ++request
  worker?.terminate()
  $('#modes').hidden = true
  function fail(text: string) {
    if (current !== request) return
    if (!finish && save.disabled) $('#name').textContent = 'No schematic'
    $('#modes').hidden = save.disabled
    status(text, !save.disabled)
    pending = undefined
    finish?.(text)
  }
  if (!/\.schem$/i.test(name)) return fail('Please choose a Sponge .schem file.')
  status('Building scene…')
  try {
    const blob =
      file ?? (await fetch($<HTMLAnchorElement>('#files a').href).then((res) => res.blob()))
    if (current !== request) return
    if (!blob) return fail('No schematic available.')
    worker = createLoader()
    worker.onerror = () => fail('Could not process the schematic. Try a smaller .schem file.')
    worker.onmessage = ({ data }) => {
      if (current !== request) return
      worker?.terminate()
      if (data.error) return fail(data.error)
      if (!keepRotation) spin(false)
      const guide = placementGuide(data)
      describePlacement(guide)
      setExportModel(data, name)
      if (!app.load(data, guide)) $('#view').textContent = 'Perspective'
      app.creatures.load(data, blob, items => {
        if (finish) generator.update(items, () => editCreatures(blob,data,items))
      }, finish ? generator.save : undefined)
      builtIn()
      if (appearance) void appearance.loaded.then(() => {
        if (current === request && appearance?.texture) return applyPack(appearance.texture, true)
      })
      $('#name').textContent = name
      $('#count').textContent =
        `${data.count.toLocaleString('en-US')} ${data.count === 1 ? 'block' : 'blocks'}`
      $('.stats').hidden = false
      $('#modes').hidden = false
      if (!finish) $('#download-schem').hidden = true
      save.disabled = false
      pending = undefined
      finish?.()
      status('')
    }
    worker.postMessage(blob)
  } catch {
    fail('Unable to open the file. Try importing another schematic.')
  }
}
$('#open').onclick = $('#import').onclick = () => picker.click()
picker.onchange = () => {
  const file = picker.files?.[0]
  if (file) {
    if (generator.importModel) generator.importModel(file)
    else load(file)
  }
  picker.value = ''
}
$('#demo').onclick = () => generator.importModel ? location.assign('?viewer') : load()
save.onclick = () => app.save($('#name').textContent!)
window.ondragover = (e) => {
  e.preventDefault()
  if (e.dataTransfer?.types.includes('Files')) $('#drop').hidden = false
}
window.ondragleave = (e) => {
  if (!e.relatedTarget) $('#drop').hidden = true
}
window.ondrop = (e) => {
  e.preventDefault()
  $('#drop').hidden = true
  const file = e.dataTransfer?.files[0]
  if (file) {
    if (generator.importModel) generator.importModel(file)
    else load(file)
  }
}
if (generator.importModel) {
  const model = new URLSearchParams(location.search).get('model')
  if (model) {
    packOpen.title = 'The full ZIP is stored on the server and shared with everyone who can access this build.'
    appearance = bindAppearance(model, snapshot, applySettings)
  }
  $('header .dropdown').hidden = true
  $('header .divider').hidden = true
  $('#name').textContent = 'New build'
  status('')
} else load()
