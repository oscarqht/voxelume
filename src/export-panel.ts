import { preparePrint, printFile, type PrintModel } from './print-model.ts'
import { visualFile } from './visual-model.ts'
import type { Schematic } from './schematic.ts'
import type { Batch } from './mesh.ts'
import type { Pack } from './textures.ts'

export function exportPanel(save: HTMLButtonElement, pack: () => Pack) {
  const open = document.querySelector<HTMLButtonElement>('#export-model')!
  const panel = document.querySelector<HTMLDialogElement>('#export-panel')!
  const options = panel.querySelectorAll<HTMLButtonElement>('fieldset button[value]')
  const submit = panel.querySelector<HTMLButtonElement>('#export-file')!
  const status = panel.querySelector('[role=status]')!,
    size = panel.querySelector('input')!
  const printing = panel.querySelector('section')!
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
  function update() {
    status.textContent = ''
    submit.disabled = false
    for (const button of options) button.setAttribute('aria-pressed', String(button.value === format))
    submit.textContent = `Download ${format === 'gltf' ? 'glTF' : format.toUpperCase()}${['gltf', 'obj'].includes(format) ? ' ZIP' : ''}`
    printing.hidden = !['3mf', 'stl'].includes(format)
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
  }
  for (const action of panel.querySelectorAll('#save, #download-schem')) {
    action.addEventListener('click', () => panel.close())
  }
  panel.onclose = () => {
    solid = undefined
  }
  panel.oncancel = (e) => {
    if (busy) e.preventDefault()
  }
  submit.onclick = async () => {
    if (!model || busy) return
    busy = true
    const controls = panel.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button,input')
    controls.forEach((c) => (c.disabled = true))
    status.textContent = 'Preparing model…'
    try {
      await new Promise((resolve) => setTimeout(resolve, 50))
      const bytes = printing.hidden
        ? await visualFile(model.batches, pack(), format)
        : printFile(solid!, scale, format === 'stl')
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
      link.download = `${name}.${format}${['gltf', 'obj'].includes(format) ? '.zip' : ''}`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      status.textContent = `Download started · ${link.download}`
    } catch (error) {
      status.textContent = `${error instanceof Error ? error.message : 'Export failed.'} Try a smaller model or another format.`
    } finally {
      busy = false
      controls.forEach((c) => (c.disabled = false))
      sync()
    }
  }
  return (data?: typeof model, title = '') => {
    model = data
    name = title.replace(/\.schem$/i, '') || 'Voxelume'
    panel.querySelector('#export-name')!.textContent = name
    solid = undefined
    if (panel.open) panel.close()
    sync()
  }
}
