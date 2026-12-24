import { preparePrint, printFile, type PrintModel } from './print-model.ts'
import { visualFile } from './visual-model.ts'
import type { Schematic } from './schematic.ts'
import type { Batch } from './mesh.ts'
import type { Pack } from './textures.ts'
import type { viewer } from './viewer.ts'
import type { RotationPath } from './orbit-capture.ts'
import { encodeRotation, rotationVideo } from './rotation-export.ts'

export function exportPanel(
  save: HTMLButtonElement, pack: () => Pack,
  app: Pick<ReturnType<typeof viewer>, 'explore' | 'exportSize' | 'captureRotation'>,
  stage: HTMLCanvasElement,
) {
  const open = document.querySelector<HTMLButtonElement>('#export-model')!
  const panel = document.querySelector<HTMLDialogElement>('#export-panel')!
  const options = panel.querySelectorAll<HTMLButtonElement>('fieldset button[value]')
  const submit = panel.querySelector<HTMLButtonElement>('#export-file')!
  const status = panel.querySelector<HTMLElement>('[role=status]')!,
    size = panel.querySelector('input')!
  const printing = panel.querySelector('section')!
  const note = panel.querySelector('#rotation-note')!
  const settings = panel.querySelector<HTMLElement>('#rotation-settings')!
  const select = (id: string) => settings.querySelector<HTMLSelectElement>(`#rotation-${id}`)!
  const path = select('path'), duration = select('length'), gifSize = select('size'), smoothness = select('fps')
  const videoSize = select('video-resolution')
  const videoDimensions = () => {
    const height = Number(videoSize.value)
    return [height * 16 / 9, height] as const
  }
  const videoUnavailable = 'Requires a supported video encoder at this size and smoothness. Try a smaller size or GIF.'
  const pathNote = settings.querySelector('#rotation-path-note')!
  const describePath = () => {
    pathNote.textContent = path.value === 'sway' ? 'Sweep left, then right, and return to your view.'
      : path.value === 'figure-eight' ? 'Sweep side to side while rising and dipping.'
      : 'Make one full turn around the model.'
  }
  describePath()
  path.onchange = describePath
  const videoLabel = panel.querySelector('#rotation-video-format')!
  const progress = panel.querySelector<HTMLProgressElement>('#rotation-progress')!
  const cancel = panel.querySelector<HTMLButtonElement>('#rotation-cancel')!
  let rotation: AbortController | undefined
  let video: Awaited<ReturnType<typeof rotationVideo>>
  let checking = false, probe = 0
  const isRotation = () => format === 'video' || format === 'gif'
  const orbit = () => app.explore.mode === 'orbit' && !app.explore.presenting
  let model: (Schematic & { batches: Batch[] }) | undefined,
    name = '',
    format = 'glb',
    solid: PrintModel | undefined
  let scale = 1,
    busy = false
  function sync() {
    open.disabled = !model || save.disabled || busy
  }
  new MutationObserver(sync).observe(save, { attributes: true, attributeFilter: ['disabled'] })
  function showRotationAvailability() {
    const compatible = orbit()
    note.textContent = compatible
      ? 'Starts from your current view · encoded on this device'
      : 'Switch to Orbit mode to download a looping rotation.'
    videoLabel.textContent = checking ? 'Checking video encoder…' : video
      ? `${video.label}${video.extension === 'webm' ? ' fallback' : ''} · loop in your player`
      : videoUnavailable
    if (!isRotation() || busy) return
    submit.textContent = format === 'gif' ? 'Download GIF' : `Download ${video?.label ?? 'Video'}`
    submit.disabled = !compatible || (format === 'video' && (checking || !video))
  }
  async function checkVideo() {
    const current = ++probe
    checking = true
    showRotationAvailability()
    const available = await rotationVideo(...videoDimensions(), Number(smoothness.value))
    if (current !== probe) return
    checking = false
    video = available
    showRotationAvailability()
  }
  videoSize.onchange = smoothness.onchange = () => { void checkVideo() }
  stage.addEventListener('modechange', () => {
    if (!orbit()) rotation?.abort()
    if (panel.open) showRotationAvailability()
  })
  stage.addEventListener('webglcontextlost', () => rotation?.abort())
  function update() {
    status.textContent = ''
    delete status.dataset.error
    submit.disabled = false
    for (const button of options) button.setAttribute('aria-pressed', String(button.value === format))
    submit.textContent = `Download ${format === 'gltf' ? 'glTF' : format.toUpperCase()}${['gltf', 'obj'].includes(format) ? ' ZIP' : ''}`
    printing.hidden = !['3mf', 'stl'].includes(format)
    settings.hidden = !isRotation()
    for (const id of ['#rotation-gif-size', '#rotation-gif-size-note'])
      settings.querySelector<HTMLElement>(id)!.hidden = format === 'video'
    for (const id of ['#rotation-video-size', '#rotation-video-size-note'])
      settings.querySelector<HTMLElement>(id)!.hidden = format !== 'video'
    if (isRotation()) showRotationAvailability()
    if (printing.hidden || !model) return
    const dims = panel.querySelector('#dimensions')!,
      warnings = panel.querySelector('#print-warnings')!
    dims.textContent = warnings.textContent = ''
    panel.querySelector('#print-notes')!.textContent =
      format === '3mf'
        ? 'Colors and filament assignment depend on your slicer.'
        : 'STL is unitless. Import as millimeters.'
    try {
      if (!size.validity.valid) throw Error('Enter a length from 1 to 5,000 mm.')
      solid ??= preparePrint(model)
      scale = size.valueAsNumber / Math.max(...solid.size)
      dims.textContent = `W × D × H · ${solid.size.map((n) => (n * scale).toFixed(2)).join(' × ')} mm`
      const notes = [...solid.warnings]
      if (solid.thin * scale < 1)
        notes.push('Thin details under 1 mm. Increase the size or check nozzle limits.')
      warnings.textContent = notes.join(' ')
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Try a smaller model.'
      submit.disabled = true
    }
  }
  for (const button of options)
    button.onclick = () => {
      format = button.value
      update()
    }
  size.oninput = update
  open.onclick = () => {
    update()
    panel.showModal()
    void checkVideo()
  }
  for (const action of panel.querySelectorAll('#save, #download-schem')) {
    action.addEventListener('click', () => panel.close())
  }
  panel.onclose = () => {
    solid = undefined
  }
  cancel.onclick = () => rotation?.abort()
  panel.oncancel = (e) => {
    if (busy) e.preventDefault()
    rotation?.abort()
  }
  submit.onclick = async () => {
    if (!model || save.disabled || busy || submit.disabled) return
    const looping = isRotation()
    if (looping && !orbit()) return
    const controller = new AbortController()
    if (looping) rotation = controller
    const original = model, filename = name
    const controls = Array.from(panel.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button:not(:disabled):not(#rotation-cancel),input:not(:disabled),select:not(:disabled)'))
    busy = true
    sync()
    controls.forEach((c) => (c.disabled = true))
    delete status.dataset.error
    status.textContent = looping ? 'Preparing rotation…' : 'Preparing model…'
    let capture: ReturnType<typeof app.captureRotation> | undefined
    try {
      let blob: Blob, extension = format + (['gltf', 'obj'].includes(format) ? '.zip' : '')
      if (looping) {
        // Capture before awaiting capability checks, layout, or rendering.
        const fps = Number(smoothness.value), frames = Number(duration.value) * fps
        const isVideo = format === 'video'
        const dimensions = isVideo ? videoDimensions() : app.exportSize(Number(gifSize.value))
        capture = app.captureRotation(path.value as RotationPath, dimensions, isVideo)
        progress.max = frames
        progress.value = 0
        progress.hidden = cancel.hidden = false
        cancel.focus()
        const selected = format === 'video' ? await rotationVideo(capture.width, capture.height, fps) : undefined
        if (isVideo && !selected) throw Error(videoUnavailable)
        extension = selected?.extension ?? 'gif'
        const label = selected?.label ?? 'GIF'
        status.textContent = `Rendering ${label} rotation…`
        blob = await encodeRotation(capture, selected, controller.signal, frames, fps, (frame) => {
          progress.value = frame
          if (frame === frames) status.textContent = `Finishing ${label}…`
        })
      } else {
        await new Promise((resolve) => setTimeout(resolve, 50))
        if (original !== model) return
        const bytes = printing.hidden
          ? await visualFile(original.batches, pack(), format)
          : printFile(solid!, scale, format === 'stl')
        blob = new Blob([new Uint8Array(bytes)])
      }
      controller.signal.throwIfAborted()
      if (original !== model) return
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = `${filename}.${extension}`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      status.textContent = `Download started · ${link.download}`
    } catch (error) {
      if (controller.signal.aborted) status.textContent = 'Rotation export cancelled.'
      else {
        status.dataset.error = ''
        status.textContent = `${error instanceof Error ? error.message : 'Export failed.'}${looping ? '' : ' Try a smaller model or another format.'}`
      }
    } finally {
      capture?.close()
      rotation = undefined
      busy = false
      progress.hidden = cancel.hidden = true
      controls.forEach((c) => (c.disabled = false))
      sync()
      if (looping && panel.open) {
        showRotationAvailability()
        if (!submit.disabled) submit.focus()
        else panel.querySelector<HTMLButtonElement>(`button[value="${format}"]`)?.focus()
      }
    }
  }
  return (data?: typeof model, title = '') => {
    rotation?.abort()
    model = data
    name = title.replace(/\.schem$/i, '') || 'Voxelume'
    panel.querySelector('#export-name')!.textContent = name
    solid = undefined
    if (panel.open) panel.close()
    sync()
  }
}
