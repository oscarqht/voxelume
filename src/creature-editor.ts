import * as T from 'three'
import { createElement, PawPrint } from 'lucide'
import { miniature } from './creature-model.ts'
import { species, limit, settle, type Creature } from './creatures.ts'
import { editCreatures, type Schematic } from './schematic.ts'

export function creatureEditor(
  canvas: HTMLCanvasElement,
  model: T.Group,
  camera: () => T.Camera,
  invalidate: () => void,
) {
  const group = new T.Group(),
    material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.87 })
  const focus = material.clone()
  focus.emissive.set(0x654014)
  const geometries = new Map<string, T.BufferGeometry>()
  const toolbar = document.querySelector('#modes')!
  const toggle = document.createElement('button'),
    panel = document.createElement('section')
  toggle.id = 'creatures'
  toggle.title = 'Creatures'
  const toggleLabel = document.createElement('span')
  toggleLabel.textContent = 'Creatures'
  toggle.append(createElement(PawPrint), toggleLabel)
  toolbar.append(toggle, panel)
  panel.hidden = true
  panel.className = 'creature-editor surface'
  panel.innerHTML = `<div><strong>Creatures</strong><button aria-label="Close creatures">×</button></div>
    <div><select aria-label="Creature type"></select><button>Add</button></div>
    <select aria-label="Selected creature"></select>
    <div><button>Move</button><button>Rotate 45°</button><button>Remove</button></div>
    <small role="status"></small><div><button>Save version</button><button>Download .schem</button></div>`
  const [kind, choice] = panel.querySelectorAll('select')
  const [close, add, move, rotate, remove, save, download] = panel.querySelectorAll('button')
  const note = panel.querySelector('small')!
  const label = (s: string) => s[0].toUpperCase() + s.slice(1).replace('_', ' ')
  for (const t of species) kind.add(new Option(label(t), t))
  let list: Creature[] = [],
    index = -1,
    action = '',
    grid: Schematic,
    file: Blob
  let changed: (list: Creature[]) => void
  function draw(edit = false) {
    panel.classList.toggle('placing', !!action)
    group.clear()
    choice.replaceChildren(new Option(`${list.length} in scene`, '-1'))
    list.forEach((c, i) => {
      if (!geometries.has(c.type)) geometries.set(c.type, miniature(c.type))
      const mesh = new T.Mesh(geometries.get(c.type), !panel.hidden && i === index ? focus : material)
      mesh.castShadow = mesh.receiveShadow = true
      mesh.position.set(c.x - grid.width / 2, c.y - grid.height / 2, c.z - grid.length / 2)
      mesh.rotation.y = -T.MathUtils.degToRad(c.yaw)
      group.add(mesh)
      choice.add(new Option(`${i + 1} · ${label(c.type)} · ${c.yaw}°`, String(i)))
    })
    choice.value = String(index)
    move.disabled = rotate.disabled = remove.disabled = index < 0
    add.disabled = list.length >= limit
    add.ariaPressed = String(action === 'add')
    move.ariaPressed = String(action === 'move')
    const c = list[index]
    note.textContent = action
      ? 'Tap a block to place · drag to orbit'
      : c
        ? `X ${c.x} · Y ${c.y} · Z ${c.z}`
        : 'Select a creature or add one on a block.'
    if (edit) changed(structuredClone(list))
    invalidate()
  }
  toggle.onclick = () => {
    if (panel.hidden) document.getElementById('overview')?.click()
    panel.hidden = !panel.hidden
    toggle.ariaPressed = String(!panel.hidden)
    action = ''
    draw()
  }
  canvas.addEventListener('modechange', () => {
    if (!panel.hidden) toggle.click()
  })
  close.onclick = () => toggle.click()
  choice.onchange = () => {
    index = Number(choice.value)
    action = ''
    draw()
  }
  add.onclick = () => {
    action = action === 'add' ? '' : 'add'
    draw()
  }
  move.onclick = () => {
    action = action === 'move' ? '' : 'move'
    draw()
  }
  rotate.onclick = () => {
    list[index].yaw = (list[index].yaw + 45) % 360
    draw(true)
  }
  remove.onclick = () => {
    list.splice(index, 1)
    index = -1
    action = ''
    draw(true)
  }
  download.onclick = async () => {
    try {
      const result = await editCreatures(file, grid, structuredClone(list))
      const link = document.createElement('a')
      link.href = URL.createObjectURL(result)
      link.download = result.name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch {
      note.textContent = 'Could not safely export this schematic.'
    }
  }
  const active = () => !panel.hidden && group.visible && !!toolbar.getClientRects().length
  let down: PointerEvent | undefined
  canvas.addEventListener('pointerdown', (e) => {
    down = e.isPrimary && !e.button ? e : undefined
  })
  canvas.addEventListener('pointermove', (e) => {
    if (down && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 5) down = undefined
  })
  canvas.addEventListener('pointerup', (e) => {
    if (
      !active() ||
      document.pointerLockElement ||
      down?.pointerId !== e.pointerId
    )
      return
    down = undefined
    const rect = canvas.getBoundingClientRect(),
      ray = new T.Raycaster()
    ray.setFromCamera(
      new T.Vector2(
        (2 * (e.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (e.clientY - rect.top)) / rect.height,
      ),
      camera(),
    )
    const hit = ray.intersectObjects(model.children, false)[0]
    if (!action) {
      const pick = ray.intersectObjects(group.children, false)[0]
      index = pick && (!hit || pick.distance < hit.distance) ? group.children.indexOf(pick.object) : -1
      draw()
      return
    }
    if (!hit?.face) return
    const p = model.worldToLocal(hit.point).addScaledVector(hit.face.normal, -0.0001)
    const x = Math.floor(p.x + grid.width / 2) + 0.5,
      z = Math.floor(p.z + grid.length / 2) + 0.5,
      y = Math.floor(p.y + grid.height / 2) + 1
    const c = action === 'move' ? list[index] : { type: kind.value as Creature['type'], yaw: 0 }
    try {
      const placed = { ...c, ...settle({ ...c, x, y, z }, grid) }
      if (action === 'add') index = list.length
      list[index] = placed
      action = ''
      draw(true)
    } catch {
      note.textContent = 'Choose a clear surface.'
    }
  })
  return {
    group,
    get active() { return active() },
    load(
      world: Schematic,
      original: Blob,
      update: (items: Creature[]) => void,
      persist?: () => Promise<void>,
    ) {
      grid = world
      file = original
      changed = update
      list = structuredClone(grid.creatures ?? [])
      index = -1
      action = ''
      panel.hidden = true
      toggle.ariaPressed = 'false'
      for (const geometry of geometries.values()) geometry.dispose()
      geometries.clear()
      save.hidden = !persist
      save.onclick = async () => {
        save.disabled = true
        try {
          await persist?.()
          note.textContent = 'Version saved.'
        } catch {
          note.textContent = 'Save failed. Download to keep your changes.'
        } finally {
          save.disabled = false
        }
      }
      draw()
    },
  }
}
