import * as T from 'three'
import { bookText, contents } from './inventories.ts'
import type { Schematic } from './schematic.ts'

function show(inv: NonNullable<ReturnType<typeof contents>>) {
  const dialog = document.createElement('dialog')
  dialog.className = 'inventory'
  dialog.setAttribute('aria-labelledby', 'inventory-title')
  const close = document.createElement('button')
  close.textContent = 'Close'
  close.onclick = () => dialog.close()
  const title = document.createElement('h2')
  title.id = 'inventory-title'
  title.textContent = inv.name || inv.title
  const info = document.createElement('p')
  info.textContent = `${inv.name ? inv.title + ' · ' : ''}${inv.items.length} / ${inv.slots} slots used · Read only`
  const grid = document.createElement('div')
  grid.className = 'inventory-grid'
  if (inv.slots <= 9) grid.style.gridTemplateColumns = `repeat(${inv.slots === 5 ? 5 : 3}, 1fr)`
  const detail = document.createElement('p')
  detail.setAttribute('role', 'status')
  detail.textContent = inv.items.length ? 'Point to an item for details' : 'Empty'
  detail.style.whiteSpace = 'pre-wrap'
  detail.style.overflowWrap = 'anywhere'
  if (inv.slots && inv.text) info.textContent += ' · ' + inv.text
  else if (inv.text) {
    detail.textContent = inv.text
    info.textContent = 'Read only'
    grid.hidden = true
  }
  for (let i = 0; i < inv.slots; i++) {
    const item = inv.items.find(s => s.slot === i)
    const slot = document.createElement(item ? 'button' : 'span')
    const position = inv.title === 'Brewing Stand' ? ['Bottle 1','Bottle 2','Bottle 3','Ingredient','Fuel'][i] : inv.slots === 3 ? ['Input', 'Fuel', 'Output'][i] : `Slot ${i + 1}`
    if (item) {
      const name = item.name || item.id.replace(/^minecraft:/, '').replaceAll('_', ' ')
      const label = document.createElement('span')
      label.textContent = name
      const count = document.createElement('b')
      count.textContent = '×' + item.count
      slot.append(label, count)
      slot.title = `${position} · ${name} ×${item.count} · ${item.id}`
      slot.setAttribute('aria-label', slot.title)
      slot.onmouseenter = slot.onfocus = slot.onclick = () => { detail.textContent = item.book ? bookText(item.book) : slot.title }
    } else slot.title = `${position} · Empty`
    grid.append(slot)
  }
  dialog.append(close, title, info, grid, detail)
  dialog.onclose = () => dialog.remove()
  if (document.pointerLockElement) document.exitPointerLock()
  document.body.append(dialog)
  dialog.showModal()
}

export function bindInventories(canvas: HTMLCanvasElement, model: T.Group, camera: () => T.Camera,
  world: () => Schematic | undefined) {
  let start: PointerEvent | undefined
  canvas.addEventListener('contextmenu', e => e.preventDefault())
  canvas.addEventListener('pointerdown', e => { start = e.button === 2 ? e : undefined })
  canvas.addEventListener('pointermove', e => {
    if (start && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 4) start = undefined
  })
  canvas.addEventListener('pointerup', e => {
    if (!start || start.pointerId !== e.pointerId || e.button !== 2) return
    start = undefined
    const grid = world()
    if (!grid) return
    const rect = canvas.getBoundingClientRect()
    const cursor = new T.Vector2()
    if (!document.pointerLockElement) cursor.set(2 * (e.clientX - rect.left) / rect.width - 1,
      1 - 2 * (e.clientY - rect.top) / rect.height)
    const ray = new T.Raycaster()
    ray.setFromCamera(cursor, camera())
    const hit = ray.intersectObjects(model.children, false)[0]
    if (!hit?.face) return
    // Mesh coordinates are centered on the schematic. Step just inside the hit face.
    const p = model.worldToLocal(hit.point).addScaledVector(hit.face.normal, -0.0001)
    const { width: w, height: h, length: d } = grid
    const x = Math.floor(p.x + w/2), y = Math.floor(p.y + h/2), z = Math.floor(p.z + d/2)
    if (x < 0 || x >= w || y < 0 || y >= h || z < 0 || z >= d) return
    const inv = contents(grid, x + w * (z + d * y))
    if (inv) show(inv)
  })
}
