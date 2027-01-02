import { threshold } from './automation-check.ts'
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
  let inventoryWorld: World | undefined
  let timer = 0
  const events = new AbortController()
  let plates = 0
  let guidance = 0
  const dispose = () => {
    events.abort()
    clearInterval(plates)
    clearInterval(guidance)
    clearTimeout(timer)
    panel.remove()
  }
  const wired = new Set<number>()
  let press: ((i: number) => boolean) | undefined
  try {
    const c = circuit(world)
    if (!c?.controls.length || (!c.outputs.length && !c.cargo)) return { dispose, wired, press, inventoryWorld }
    const cargo = c.cargo?.feeds.length === 1 && c.cargo.boxes.length ? c.cargo : undefined
    let refill: HTMLButtonElement | undefined
    if (cargo) inventoryWorld = { ...world, inventories: new Map(world.inventories) }
    const vault = c.nodes.some(i => c.name(i)==='sticky_piston' && Math.abs(c.direction(i))===1)
      ? threshold(c,world.width,world.length) : undefined
    const intake = cargo ? c.intakeControl ?? (c.controls.length===1 ? c.controls[0] : undefined) : undefined
    let motion: 'opening' | 'closing' | undefined
    const occupied = () => {
      const p = position()
      return p && vault && Math.abs(p.x-vault.spawn.x)<1.8 && p.y<vault.spawn.y+3 && p.y+1.8>vault.spawn.y &&
        Math.abs(p.z-(vault.spawn.z-2))<1.8
    }
    const layer = world.width * world.length
    const level = (i: number) => Math.floor(i / layer)
    for (const i of c.doors) { wired.add(i); wired.add(i + layer) }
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
    const lift = c.lift
    if (lift) world.spawn = { ...lift.spawn }
    if (vault) world.spawn = { ...vault.spawn }
    const limit = cargo ? 160 : lift ? 100 : 40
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
    const switches = new Map<number, HTMLButtonElement>()
    const reading = document.createElement('span')
    reading.className = 'signal'
    panel.append(reading)
    const wires = c.nodes.filter(i => c.name(i) === 'redstone_wire')
    const lamps = c.outputs.filter(i => c.name(i) === 'redstone_lamp').reverse()
    const repeaters = c.nodes.filter(i => c.name(i) === 'repeater')
    if (lamps.length > 1 && lamps.length <= 8) reading.title = lamps.map(c.xyz).join(' · ')
    let last = ''
    let destination = 0
    if (lift) {
      const guide = document.createElement('span')
      panel.append(guide)
      guidance = window.setInterval(() => {
        const p = position()
        const text = !p ? 'Walk · R to enter lobby' : lift.threshold(p) ? 'Clear doorway' :
          lift.aboard(p) ? `On board · Y${p.y} · ${lift.busy ? 'Hold still' : `1–${lift.stops.length} to ride · S to exit`}` :
          `Walk · Y${Math.floor(p.y)} · E to call`
        if (guide.textContent !== text) guide.textContent = text
      }, 100)
    }
    function paint(force = false) {
      const signature = [...c!.nodes, ...wired].map(i => world.ids[i]).join(',') + (lift ? `/${lift.height()}/${lift.busy}` : '')
      const redraw = force || signature !== last
      if (!redraw && !cargo && !vault) return
      last = signature
      for (const [i, b] of switches) b.setAttribute('aria-pressed', String(c!.on(i)))
      reading.textContent = [
        wires.length ? `Dust · ${Math.max(...wires.map(c!.signal))}/15` : '',
        lamps.length > 1 && lamps.length <= 8 ? `Lamps · ${lamps.map(i => Number(c!.on(i, 'lit'))).join('')}` : '',
        repeaters.some(i => c!.on(i, 'locked')) ? 'Locked' : '',
      ].filter(Boolean).join(' · ')
      const active = c!.outputs.filter((i) => /extended=true|lit=true|open=true/.test(c!.state(i))).length
      status.textContent = `${active}/${c!.outputs.length} active`
      if (lift) {
        const at = lift.stops.findIndex(s => s.y === lift.height())
        const open = at >= 0 && c!.on(lift.stops[at].gate, 'open')
        status.textContent = lift.busy ? `Y${lift.height()} → F${destination} · ${open ? 'Closing' : 'Locked'}` :
          `F${at+1} · ${open ? 'Open' : 'Closed'}`
        for (const [i,b] of switches) {
          b.disabled = lift.busy
          b.setAttribute('aria-pressed', String(lift.stops[lift.busy ? destination-1 : at]?.button === i))
        }
      }
      if (vault) {
        const clear = vault.face.filter(i => !world.ids[i] && !world.ids[i-world.width] && !world.ids[i+world.width]).length
        status.textContent = `3×3 · ${motion ? 'Moving' : clear===9 ? 'Open' : clear===0 ? 'Closed' : 'Blocked'} · ${clear}/9 clear`
        for (const [i,b] of switches) if (i!==intake) {
          b.disabled = !!motion
          b.textContent = clear===9 ? 'Close door' : 'Open door'
        }
      }
      if (cargo) {
        for (const [i,inv] of cargo.stock) inventoryWorld!.inventories!.set(i,inv)
        const feed = cargo.feeds[0]
        const locked = feed !== undefined && !c!.on(feed-layer,'enabled')
        status.textContent = (vault ? status.textContent+' · ' : '') + `Intake ${cargo.count(feed)} · ${locked ? 'Locked' : cargo.busy() ? 'Sorting' : cargo.count(feed) ? 'Stalled' : 'Idle'}`
        if (refill) refill.disabled = cargo.busy() || !!cargo.count(feed)
        reading.textContent = cargo.boxes.slice(0,8).map((i,n) => `${cargo.stock.get(i)?.name || `Box ${n+1}`} ${cargo.count(i)}`).join(' · ')
        reading.title = cargo.boxes.slice(0,8).map(c!.xyz).join(' · ')
        const lever = intake === undefined ? undefined : switches.get(intake)
        if (lever) lever.textContent = locked ? 'Start sorting' : 'Lock intake'
      }
      if (!redraw) return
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
        if (motion==='closing' && occupied()) {
          status.textContent = 'Clear doorway first'
          timer = window.setTimeout(step, 100)
          return
        }
        if (lift?.busy && !lift.moving && lift.threshold(position())) {
          timer = window.setTimeout(step, 100)
          return
        }
        if (!remaining--) throw Error('Timing limit reached')
        const pending = c!.tick(position())
        if (!c!.switching) motion = undefined
        paint()
        timer = pending ? window.setTimeout(step, 100) : 0
      } catch (e) {
        timer = 0
        motion = undefined
        if (!lift) c!.reset()
        paint()
        status.textContent = String(e)
      }
    }
    press = i => {
      if (paused() || !c.controls.includes(i) || (motion && i!==intake)) return false
      if (vault && i!==intake) {
        const closing = vault.face.some(j => !world.ids[j])
        if (closing && occupied()) { status.textContent = 'Clear doorway first'; return false }
        motion = closing ? 'closing' : 'opening'
      }
      if (lift) {
        if (lift.busy) return false
        destination = lift.stops.findIndex(s => s.button === i)+1
      }
      c.press(i)
      remaining = limit
      if (!timer) step()
      else paint()
      return true
    }
    const ordered = lift ? c.controls.slice().reverse() : c.controls
    ordered.forEach((i, n) => {
      const label = c.name(i).replace('stone_', '').replace('_', ' ')
      const b = button(lift ? `F${n+1}` : `${label} · Y${level(i)}`, () => press!(i))
      switches.set(i, b)
      b.title = `${n + 1} · ${i % world.width}, ${level(i)}, ${Math.floor(i / world.width) % world.length}`
    })
    if (cargo) {
      const feed = cargo.feeds[0], sample = world.inventories?.get(feed)?.items
      if (sample?.length) refill = button('Add batch', () => {
        if (cargo.count(feed) || cargo.busy()) return
        cargo.stock.get(feed)!.items = sample.map(s => ({ ...s }))
        remaining = limit
        if (!timer) step()
      })
    }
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
          (e.code !== 'KeyE' && !(lift && /^Digit[1-6]$/.test(e.code))) ||
          e.ctrlKey || e.altKey || e.metaKey ||
          e.repeat ||
          paused() ||
          !position() ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement
        )
          return
        if (lift && e.code !== 'KeyE') {
          const stop = lift.stops[Number(e.code.slice(-1))-1]
          if (stop?.button !== undefined && lift.aboard(position())) press!(stop.button)
          return
        }
        const closest = c.controls
          .filter((i) => distance(i) < 4.5 && !c.name(i).endsWith('_pressure_plate'))
          .sort((a, b) => distance(a) - distance(b))[0]
        if (closest !== undefined) press!(closest)
      },
      { signal: events.signal },
    )
    const pads = c.controls.filter((i) => c.name(i).endsWith('_pressure_plate'))
    if (pads.length)
      plates = window.setInterval(() => {
        const pos = position()
        if (!pos || paused()) return
        const i = c.plateAt(pos)
        if (i !== undefined) press!(i)
      }, 100)
    const y = vault ? level(vault.start)+1 : cargo ? level(cargo.hoppers.at(-1)!)-1 : level(c.outputs[0])
    if (!lift && y > 1) {
      const section = button('Cutaway', () => {
        cut = cut === world.height - 1 ? y : cut === y ? y - 1 : world.height - 1
        section.textContent = cut === y ? 'Show below' : cut === y - 1 ? 'Show all' : 'Cutaway'
        paint(true)
      })
    }
    button('Reset circuit', () => {
      if (occupied()) { status.textContent = 'Clear doorway first'; return }
      if (lift && (lift.aboard(position()) || lift.threshold(position()))) {
        status.textContent = 'Exit or press R before reset'
        return
      }
      clearTimeout(timer)
      timer = 0
      motion = undefined
      c.reset()
      remaining = limit
      last = ''
      step()
    })
    remaining = limit
    timer = window.setTimeout(step, 0)
    panel.title = 'Tap a control in the scene, or press E nearby in Walk mode.'
    document.body.append(panel)
  } catch (e) {
    panel.textContent = String(e)
    document.body.append(panel)
  }
  return { dispose, wired, press, inventoryWorld }
}
