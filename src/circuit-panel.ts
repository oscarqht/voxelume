import { circuit } from './circuit.ts'
import type { World } from './movement.ts'

export function circuitPanel(
  world: World,
  draw: (world: World) => void,
  paused: () => boolean,
  position: () => World['spawn'] | undefined,
) {
  const panel = document.createElement('div')
  panel.id = 'circuit'
  let timer = 0
  const events = new AbortController()
  let plates = 0
  const dispose = () => {
    events.abort()
    clearInterval(plates)
    clearTimeout(timer)
    panel.remove()
  }
  try {
    const c = circuit(world)
    if (!c?.controls.length || !c.outputs.length) return dispose
    const layer = world.width * world.length
    const level = (i: number) => Math.floor(i / layer)
    // Prefer the front landing of an opposed sliding deck to a rooftop spawn.
    const entrance = c.outputs
      .slice()
      .reverse()
      .find((i) => {
        const landing = i + 2 + world.width
        return (
          (i % world.width) + 5 < world.width &&
          level(landing) === level(i) &&
          c.state(i).includes('facing=east') &&
          c.state(i + 5).includes('facing=west') &&
          c.name(i + 1) === 'piston_head' &&
          c.name(i + 4) === 'piston_head' &&
          c.name(landing).endsWith('_planks') &&
          c.name(i + 2).endsWith('_planks') &&
          [landing, i + 2].every(
            (j) =>
              j + 2 * layer < world.ids.length && !world.ids[j + layer] && !world.ids[j + 2 * layer],
          )
        )
      })
    if (entrance !== undefined)
      world.spawn = {
        x: (entrance % world.width) + 2.5,
        y: level(entrance) + 1,
        z: (Math.floor(entrance / world.width) % world.length) + 1.5,
      }
    const status = document.createElement('strong')
    status.role = 'status'
    panel.append(status)
    const button = (label: string, action: () => void) => {
      const b = document.createElement('button')
      b.textContent = label
      b.onclick = () => {
        if (!paused()) action()
      }
      panel.append(b)
      return b
    }
    let cut = world.height - 1
    function paint() {
      const active = c!.outputs.filter((i) => /extended=true|lit=true/.test(c!.state(i))).length
      status.textContent = `${active}/${c!.outputs.length} active`
      if (cut === world.height - 1) draw(world)
      else draw({ ...world, ids: world.ids.slice().fill(0, (cut + 1) * layer) })
    }
    let remaining = 0
    function step() {
      if (paused()) {
        timer = window.setTimeout(step, 150)
        return
      }
      try {
        if (!remaining--) throw Error('Timing limit reached')
        const pending = c!.tick()
        paint()
        timer = pending ? window.setTimeout(step, 100) : 0
      } catch (e) {
        timer = 0
        c!.reset()
        paint()
        status.textContent = String(e)
      }
    }
    c.controls.forEach((i, n) => {
      const label = c.name(i).replace('stone_', '').replace('_', ' ')
      const b = button(`${label} · Y${level(i)}`, () => {
        if (timer) return
        c.press(i)
        remaining = 40
        step()
      })
      b.title = `${n + 1} · ${i % world.width}, ${level(i)}, ${Math.floor(i / world.width) % world.length}`
    })
    const distance = (i: number) => {
      const pos = position()
      return pos
        ? Math.hypot(
            pos.x - (i % world.width) - 0.5,
            pos.y + 1.5 - level(i) - 0.5,
            pos.z - (Math.floor(i / world.width) % world.length) - 0.5,
          )
        : Infinity
    }
    document.addEventListener(
      'keydown',
      (e) => {
        if (
          e.code !== 'KeyE' ||
          e.repeat ||
          paused() ||
          timer ||
          !position() ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement
        )
          return
        const closest = c.controls
          .filter((i) => distance(i) < 4.5 && c.name(i) !== 'stone_pressure_plate')
          .sort((a, b) => distance(a) - distance(b))[0]
        if (closest !== undefined) {
          c.press(closest)
          remaining = 40
          step()
        }
      },
      { signal: events.signal },
    )
    const pads = c.controls.filter((i) => c.name(i) === 'stone_pressure_plate')
    if (pads.length)
      plates = window.setInterval(() => {
        const pos = position()
        if (!pos || paused()) return
        const i = Math.floor(pos.x) + world.width * Math.floor(pos.z) + layer * Math.floor(pos.y)
        if (pads.includes(i)) {
          c.press(i)
          remaining = 40
          if (!timer) step()
        }
      }, 100)
    const y = level(c.outputs[0])
    if (y > 1) {
      const section = button('Cutaway', () => {
        cut = cut === world.height - 1 ? y : cut === y ? y - 1 : world.height - 1
        section.textContent = cut === y ? 'Show below' : cut === y - 1 ? 'Show all' : 'Cutaway'
        paint()
      })
    }
    button('Reset circuit', () => {
      clearTimeout(timer)
      timer = 0
      c.reset()
      paint()
    })
    status.textContent = 'Redstone'
    document.body.append(panel)
  } catch (e) {
    panel.textContent = String(e)
    document.body.append(panel)
  }
  return dispose
}
