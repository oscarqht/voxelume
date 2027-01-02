import { vault, warehouse, translateOps, sorterRequest, vaultRequest } from './automation-design.ts'
import { floors, liftDesign } from './lift-design.ts'
import { importContext, restore, mergeActors, type ActorEdit } from './preservation.ts'
import { stages, context, type Checkpoint } from './sections.ts'
import { capacity } from './capacity.ts'
import { placements, entityTag, species, type Creature } from './creatures.ts'
import { SupportError, resolvePlacement, encodeBlocks } from './buildings.ts'
import { pairChests } from './chests.ts'
import { registry } from './java-registry.ts'
import { entityKind, settings, tags, type Settings } from './entities.ts'
import { inventories, type Inventory } from './inventories.ts'
import { checkCircuit, contract } from './circuit-check.ts'
import { CircuitError } from './circuit.ts'
import { lines, type Activity } from './plan-stream.ts'
import { Int16, Int32, write } from 'nbtify'

export interface Turn {
  text: string
  references: string[]
  reply: string
}

// Exclude technical, transient and operator-only states from model output.
const excluded = new Set(`cave_air void_air barrier light moving_piston structure_void structure_block jigsaw
  command_block repeating_command_block chain_command_block`.split(/\s+/))
const blocks = [...registry.keys()].filter(name => !excluded.has(name))
const persistentBlocks = new Set(blocks.filter(name => registry.get(name)?.persistent?.includes('true')))

export function blockState(input: string) {
  const state = input.trim().toLowerCase().replace(/^minecraft:/, '')
  const match = /^([a-z0-9_]+)(?:\[([^\[\]]+)\])?$/.exec(state)
  if (!match || excluded.has(match[1])) return
  const [, name, properties] = match
  const allowed = registry.get(name)
  if (!allowed) return
  const values = new Map<string, string>()
  for (const pair of properties?.split(',') ?? []) {
    const [key, value, extra] = pair.trim().split(/\s*=\s*/)
    if (extra !== undefined || values.has(key) || !allowed || !Object.hasOwn(allowed, key) ||
      !allowed[key].includes(value)) return
    values.set(key, value)
  }
  if (persistentBlocks.has(name)) values.set('persistent', 'true')
  if (name.endsWith('_stairs') && !values.has('facing')) values.set('facing', 'north')
  const fields = [...values].map(([key, value]) => `${key}=${value}`).sort()
  return fields.length ? `${name}[${fields.join(',')}]` : name
}

export const prompt = `Create a Minecraft Java WorldEdit schematic of the requested subject from text, reference images or videos. Build the subject itself, not a building themed after it, unless requested.
Any subject and scale are welcome: tiny props, characters, creatures, sculptures, vehicles, trees, terrain, buildings, or entire scenes. These are examples, not a list of restrictions.
Match the requested dimensions and proportions. If no size is given, choose a scale that captures the defining features without unnecessary bulk or empty space. Keep miniatures simple and recognizable. For large builds, establish the main forms with broad fills, then layer in details. If the request exceeds the limits below, scale it down proportionally and note the change in the summary.
Default to a full 3D form with a recognizable silhouette, colors and details from multiple angles. Infer unseen sides from the references and description. Honor flat designs such as pixel art or signs when requested. Add walkable interiors, entrances, stairs, lighting and headroom only where appropriate to the subject and scale. Do not add an unrelated base or backdrop.

Return ONLY a JSON object with summary (short description), size ([width,height,depth]) and ops (array of ordered operations, nonempty for a new build). Y is up; front faces +Z.
Each operation is [kind,block,x1,y1,z1,x2,y2,z2] with inclusive integer coordinates from min to max inside the zero-based size. Use "fill" for a solid cuboid or single block, "shell" for its six outer faces. Later operations overwrite earlier ones. Use air to carve. Leave at least one non-air block.
Use compact cuboids. Sponge axes 1–65535; preview supports 16,777,216 positions including air. Never silently shrink a request. For refinements send ONLY new operations to overlay the previous plan. Preserve unaffected parts and keep size unchanged or expand it.
Use real water and lava sources, not glass, wool or magma substitutes. For rivers, waterfalls, lava falls, fountains and natural pools use water or lava, leave the flow path clear and include terrain and room for flow. For decorative suspended fluids ONLY, use floating_water or floating_lava per operation (exported as real sources with invisible side and bottom barriers). Reserve one cell of clearance below and around them. Use explicit air cuts for intentional outlets. Mix these independently within a build.
For furnished interiors use real crafting_table, chest, barrel, furnace, blast_furnace and smoker blocks where appropriate. Face fronts into the room (e.g. furnace[facing=south], toward +Z). Leave clearance above chests. Two adjacent same-facing chests side by side pair automatically; use type=single to keep separate. For stocked containers add an optional top-level inventories array, e.g. [{"pos":[1,1,2],"name":"Supplies","items":[{"slot":0,"id":"bread","count":6,"name":"Rations"}]}]. Use real Java item IDs and legal stack sizes. Names optional. Slots 0–26 per chest half or barrel, 0–2 for furnaces and smokers (input, fuel, output). Only include changed inventories on edits; items:[] empties one.
Trapped chests pair only with trapped chests. Shulker boxes hold slots 0–26, never other shulkers. Ender chests are personal; never stock them.
Carve two clear cells for each door and bed. Place only the lower door (oak_door[facing=south,hinge=left]) or bed foot (red_bed[facing=north], head extends toward -Z). Use open=true for open doors, trapdoors or gates. Put ladders and wall torches facing away from solid backing. Place torches and lanterns on supports or use lantern[hanging=true] directly below a ceiling. Fence, pane, wall connections and stair corners are automatic; stair facing points uphill.
For double doors, put two lower blocks of the same door type at the same Y, side by side perpendicular to their shared facing. Looking in that facing direction, give the left leaf hinge=left and the right leaf hinge=right, so the hinges are at the outer jambs. For north the right leaf is at +X from the left leaf; for east at +Z, south at -X, west at -Z. Set open for each leaf as requested.
For a 3×3 seamless piston door include vaultOrigin:[x,y,z] and reserve 14×8×15 empty blocks (width,height,depth); the lever-operated door faces +Z, local opening X6–8 Y3–5 Z9. For automatic item sorting include sorterOrigin:[x,y,z] and reserve 14×8×11 for a lever-locked intake, iron, gold and diamond filters plus overflow. For both, include both origins in non-overlapping bays with independent levers. They expand into ordinary blocks and inventories. Keep access clear; do not repeat origins on edits to installed mechanisms.
For a passenger elevator (2-6 floors in preview, default 3; only 2 and 3 have verified Java stops and express interlocks), keep the exact requested floor count. Never claim that preview proves server safety. For a new lift include elevatorOrigin:[x,y,z] in the JSON alongside ordinary ops. Reserve an empty 20 wide × (4*floorCount+4) high × 17 deep bay there. The compiler inserts a two-way piston lift with wired calls, automatic door interlocks and deck, facing +Z. Relative to that origin F1 feet are at Y4, then every 4 blocks; connect landings at X9 Z16. Do not overwrite its controls, shaft or walkways. When editing an existing lift, preserve the expanded blocks and omit elevatorOrigin unless installing a new one.
Use real Java 1.21.1 workstations and crops on suitable soil. Support rails from below; specify shape for junctions and slopes. Use redstone only when requested. For interactive previews connect floor-mounted lever, stone_button or stone_pressure_plate to redstone_lamp or piston via supported redstone_wire and repeaters. Use paired doors, torches, comparators (compare/subtract), observers or stepped dust where needed. Repeaters/comparators face the input, observers the watched cell. Dust loses one per step. One redstone tick is 100ms. Start doors closed; leave two clear approach cells before a pressure plate doorway and a clear landing beyond. Use two vertically stacked sticky pistons and solid payloads for hidden doors. The exported blocks must also work on a Minecraft Java server. Explicitly orient dust arms (east/west/north/south=side, up or none); a powered dot is not a sideways output. To invert an input, mount the lever on the solid block carrying the torch, not on the floor next to it. One redstone tick = two game ticks. Lamps take four game ticks to turn off. Verify initial state, every trigger, timing, travel and reset.
For XOR combine A−B and B−A subtract comparators with isolated outputs. For D latches use two initially off levers: data into a repeater, lock via a second repeater pointing into its side. For a button T flip-flop read a copper_bulb with a comparator into a lamp. For 2–4 bit binary counters use one stone button, one lamp per bit, and invert each comparator output through a block and wall torch into the next bulb (initially powered but unlit) for falling-edge carry. For a pulse extender route a one-tick observer pulse through a delayed repeater. Pulse width is distinct from propagation delay.
Inventory slots: hopper 0–4, brewing_stand 0–2 one bottle/potion each, 3 ingredient, 4 blaze_powder, dispenser/dropper/crafter 0–8, chiseled_bookshelf 0–5 (one book per slot). written_book items require book:{title,author,pages:[plain strings]}.
Optional top-level entities array: one object per configured cell, never raw NBT. Examples by block: sign {"pos":[1,2,3],"front":["Welcome"],"back":[],"color":"black","glowing":true,"waxed":false}, banner {"pos":[2,2,3],"patterns":[{"pattern":"cross","color":"white"}]}, lectern {"pos":[3,1,2],"book":{"title":"Guide","author":"Builder","pages":["Welcome"]},"page":0}. Also use pos plus furnace burnTime/cookTime/cookTimeTotal in ticks, brewing_stand fuel/brewTime, hopper cooldown, crafter disabledSlots:[0,1], spawner mob (e.g. zombie) and delay. Only send changed records; pos alone clears configuration.
Use ONLY these exact block strings (Java properties allowed): floating_water floating_lava ${blocks.join(' ')}`

type Op = ['fill' | 'shell', string, number, number, number, number, number, number]
const circuitBlock = /piston|redstone|repeater|comparator|button|lever|pressure_plate|observer|command_block|copper_bulb/i
function replaceable(block: string) {
  return !circuitBlock.test(block) && /^[a-z0-9_:,= \[\]-]{1,160}$/i.test(block) && !!block.trim()
}

export function validOperation(op: Op, size: number[]) {
  if (!Array.isArray(op) || op.length !== 8) return false
  const [kind, block, x, y, z, X, Y, Z] = op
  return (kind === 'fill' || kind === 'shell') && typeof block === 'string' && block.length <= 160 &&
    op.slice(2).every(Number.isInteger) && x >= 0 && y >= 0 && z >= 0 &&
    x <= X && y <= Y && z <= Z && X < size[0] && Y < size[1] && Z < size[2]
}

export interface Plan {
  /** Provider input only; expanded into ops before saving. */
  vaultOrigin?: number[]
  sorterOrigin?: number[]
  elevatorOrigin?: number[]
  preserved?: string
  pairedDoors?: true
  moves?: ActorEdit[]
  creatures?: Creature[]
  entities?: Settings[]
  inventories?: Inventory[]
  circuitIntent?: string
  requirements?: string
  size: number[]
  ops: Op[]
}

export async function compile(raw: unknown, previous?: Plan,
  replace?: (block: string, choices: readonly string[]) => Promise<string>,
  requirePiston = false, signal?: AbortSignal,
) {
  return assemblePlan(raw, previous, replace, requirePiston, false, signal)
}

// Streamed generation previews use strict placement without the support repair loop.
export function compileGenerationPreview(raw: Plan, previous?: Plan) {
  return assemblePlan(raw, previous, undefined, false, false, undefined, true)
}

// Generation alone can propose additions. Only the fully compiled candidate leaves this loop.
export async function compileGenerated(raw: Plan, previous: Plan | undefined,
  replace: Parameters<typeof compile>[2], signal: AbortSignal, update: (info: Activity) => void, request: PlanRequest = requestPlan,
  intent = '', requirePiston = false,
) {
  // Reversed corners still describe the same cuboid. Never clamp out-of-bounds
  // coordinates or modify a previous plan to make an invalid edit fit.
  // Expand a requested bay into ordinary editable block operations once. Neither
  // the exported schematic nor the simulator needs a plan or a hidden marker.
  const keys: ('vaultOrigin' | 'sorterOrigin' | 'elevatorOrigin')[] = []
  if (vaultRequest.test(intent)) keys.push('vaultOrigin')
  if (sorterRequest.test(intent)) keys.push('sorterOrigin')
  if (!keys.length && floors(intent)) keys.push('elevatorOrigin')
  const bays: { origin: number[], size: number[] }[] = []
  for (const key of keys) {
    const origin = raw?.[key]
    if (origin === undefined) continue
    if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(Number.isSafeInteger) || !Array.isArray(raw.ops))
      throw new CircuitError(`Invalid ${key}: provide [x,y,z] within the build`)
    const bay: Plan = key === 'vaultOrigin' ? vault() : key === 'sorterOrigin' ? warehouse() : liftDesign(floors(intent))
    if (!Array.isArray(raw.size) || bay.size.some((n,i) => origin[i] < 0 || origin[i]+n > raw.size[i]))
      throw new CircuitError(`${key === 'elevatorOrigin' ? 'Elevator' : key} bay needs ${bay.size.join('×')} blocks within the build`)
    if (bays.some(b => origin.every((v,i) => v < b.origin[i]+b.size[i] && v+bay.size[i] > b.origin[i])))
      throw new CircuitError(`Overlapping automation bays at ${origin}. Reserve separate spaces for the door and sorter.`)
    bays.push({ origin, size:bay.size })
    const moduleOps = translateOps(bay.ops, origin)
    raw = { ...raw, ops: [...moduleOps, ...raw.ops] }
    if (bay.inventories) {
      const stock = bay.inventories.map(inv => ({ ...inv, pos: inv.pos.map((v,i) => v+origin[i]) }))
      if (raw.inventories !== undefined && !Array.isArray(raw.inventories)) throw new CircuitError('Invalid sorter inventory list')
      raw.inventories = [...stock, ...(raw.inventories ?? [])]
    }
  }
  let candidate = raw
  if (Array.isArray(raw?.ops) && Array.isArray(raw.size)) {
    const fixes = new Map<number, Op>()
    for (const [i, op] of raw.ops.entries()) {
      if (!Array.isArray(op) || op.length !== 8 || validOperation(op, raw.size)) continue
      const [kind, block, x,y,z, X,Y,Z] = op
      if (![x,y,z,X,Y,Z].every(Number.isInteger)) continue
      const ordered: Op = [kind, block, Math.min(x,X), Math.min(y,Y), Math.min(z,Z),
        Math.max(x,X), Math.max(y,Y), Math.max(z,Z)]
      if (validOperation(ordered, raw.size)) fixes.set(i, ordered)
    }
    if (fixes.size) {
      update({ characters: 0, stage: 'Repairing operation bounds', detail: 'Ordering reversed corners…' })
      candidate = { ...raw, ops: raw.ops.map((op, i) => fixes.get(i) ?? op) }
    }
  }
  let rejected: Op | undefined
  const choices = new Map<string, string>()
  const choose = replace && (async (block: string, options: readonly string[]) => {
    if (!choices.has(block)) choices.set(block, await replace(block, options))
    return choices.get(block)!
  })
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted()
    try {
      return await assemblePlan(candidate, previous, choose, requirePiston, false, signal, true, intent)
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof SupportError) || attempt > 3) throw error
      const stage = `Repairing placement (${attempt}/3)`
      update({ characters: 0, stage, detail: error.message })
      const additions: Op[] = []
      const [w,,d] = candidate.size
      for (const [i, material] of error.fixtures) {
        const x = i % w, y = Math.floor(i / (w*d)), z = Math.floor(i / w) % d
        additions.push(['fill', material, x,y,z, x,y,z])
      }
      if (!additions.length) {
        if (!error.targets.length) throw error
        const messages = [
          { role: 'system', content: 'Repair a Minecraft placement error. Return only JSON {"size":[width,height,depth],"ops":[["fill","stone",x,y,z,x,y,z]]}. Choose one appropriate Java support block and one listed empty target. Do not change the design or dimensions.' },
          { role: 'user', content: JSON.stringify({ issue: error.message, targets: error.targets,
            size: candidate.size, recent: candidate.ops.slice(-24), rejected }) },
        ]
        const patch = await request(messages, signal, info => update({ ...info, stage }))
        signal.throwIfAborted()
        const op = patch?.ops?.[0]
        if (!Array.isArray(patch?.ops) || patch.ops.length !== 1 || !validOperation(op, candidate.size) ||
            op[0] !== 'fill' || !blockState(op[1]) || blockState(op[1]) === 'air' ||
            !error.targets.some(([x,y,z]) => op[2] === x && op[3] === y && op[4] === z &&
              op[5] === x && op[6] === y && op[7] === z)) {
          if (attempt === 3) throw error
          rejected = validOperation(op, candidate.size) ? op : undefined
          continue
        }
        additions.push(op)
      }
      rejected = undefined
      candidate = { ...candidate, ops: candidate.ops.concat(additions) }
      update({ characters: 0, stage: 'Revalidating build', detail: `Checking ${additions.length} added support${additions.length === 1 ? '' : 's'}…` })
    }
  }
}

// Only recovery can produce an unfinished file. Never use this path for library saves.
export function recoverDraft(raw: Plan, previous?: Plan) {
  return assemblePlan(raw, previous, undefined, false, true, undefined, true)
}

async function assemblePlan(raw: unknown, previous: Plan | undefined,
  replace: ((block: string, choices: readonly string[]) => Promise<string>) | undefined,
  requirePiston: boolean, draft: boolean, signal?: AbortSignal, generated = false, circuitText?: string,
) {
  signal?.throwIfAborted()
  const invalid = Error(
    'Invalid structure plan. Retry with a simpler design.',
  )
  const large = Error('Schematic palette or block entity storage exhausted.')
  if (!raw || typeof raw !== 'object') throw invalid
  const preserved = previous ? previous.preserved : (raw as Plan).preserved
  const moves = (raw as Plan).moves
  const { size, ops, summary, creatures, entities, inventories: changes } = raw as Plan & { summary?: string }
  if (
    !Array.isArray(size) ||
    size.length !== 3 ||
    !Array.isArray(ops) ||
    (!ops.length && !(!previous && preserved) && !(previous && (moves?.length || changes?.length || entities?.length || Array.isArray(creatures)))) ||
    size.some((v, i) => !Number.isInteger(v) || v < (previous?.size[i] ?? 1))
  )
    throw invalid
  const [w, h, d] = size
  const base = previous?.ops ?? []
  const { batch, bytes: allowance } = capacity(size, base.length + ops.length)
  const plan: Plan = { size, ops: [...base, ...ops] }
  const data = new Uint16Array(w * h * d)
  const saved = preserved ? await restore(preserved,size) : undefined
  if (saved) {
    plan.preserved = preserved
    for (const i of saved.cells.keys()) data[i] = 65535
  }
  if (moves?.length && !saved) throw Error('Invalid actor moves: this build has no imported actors.')
  const requirements = (raw as Plan).requirements ?? previous?.requirements
  if (typeof requirements === 'string') plan.requirements = requirements.slice(-4000)
  const palette = new Map([['air', 0]])
  const intent = new Uint8Array(plan.ops.some(op => op?.[1] === "floating_water" || op?.[1] === "floating_lava") ? data.length : 0) // 1: suspended, 2: explicit opening
  let remaining = batch
  let budget = allowance // bound repeated overwrites as well as final volume
  const replacements = new Map<string, string>()
  const retained: Plan['ops'] = []
  let prior: Uint16Array | undefined
  for (const [index, op] of plan.ops.entries()) {
    if (index === base.length && (previous?.inventories?.length || previous?.entities?.length)) prior = data.slice()
    const optional = draft && index >= base.length
    if (!validOperation(op, size)) {
      if (optional) continue
      throw Error(`Invalid operation ${index + 1}: expected fill or shell with ordered coordinates inside ${size.join(' × ')}.`)
    }
    const [kind, block, x, y, z, X, Y, Z] = op
    const floating = /^floating_(water|lava)$/.exec(block)
    let state = floating?.[1] ?? blockState(block) ?? replacements.get(block)
    if (!state) {
      if (optional) continue
      if (circuitBlock.test(block))
        throw new CircuitError(`Unsupported circuit state: ${block}. No decorative replacement was made.`)
      if (!replaceable(block)) throw invalid
      if (!replace) throw Error(`Unsupported block “${block}” in operation ${index + 1}.`)
      state = await replace(block, blocks)
      if (!blocks.includes(state)) throw invalid
      if (persistentBlocks.has(state)) state = blockState(state)!
      replacements.set(block, state)
    }
    // Keep the exported palette and future refinement context identical.
    if (!floating && block !== state) plan.ops[index] = [kind, state, x, y, z, X, Y, Z]
    const volume = (X - x + 1) * (Y - y + 1) * (Z - z + 1) - (kind === 'shell'
      ? Math.max(0,X-x-1)*Math.max(0,Y-y-1)*Math.max(0,Z-z-1) : 0)
    if (optional && ((!palette.has(state) && palette.size >= 65535) || volume > budget)) continue
    if (draft) retained.push(plan.ops[index])
    if (!palette.has(state)) palette.set(state, palette.size)
    const id = palette.get(state)!
    budget -= volume
    if (budget < 0) throw Error('Repeated overlays exceed the safe processing budget.')
    if (id >= 65535) throw large
    for (let j = y; j <= Y; j++) {
      for (let k = z; k <= Z; k++) {
        if (signal && (remaining -= X-x+1) <= 0) {
          await new Promise(resolve => setTimeout(resolve, 0))
          signal.throwIfAborted()
          remaining = batch
        }
        const start = x + w * (k + d * j), end = start + X - x
        const mark = floating ? 1 : id === 0 ? 2 : 0
        if (kind === 'shell' && j !== y && j !== Y && k !== z && k !== Z) {
          data[start] = data[end] = id
          if (intent.length) intent[start] = intent[end] = mark
        } else {
          data.fill(id, start, end + 1)
          if (intent.length) intent.fill(mark, start, end + 1)
        }
      }
    }
  }
  // The sentinel detects every overlay, including air and same-material replacements.
  if (saved) for (const [i,cell] of saved.cells) {
    if (data[i] !== 65535) throw Error(`Protected imported block at (${cell.Pos.join(', ')}). Edit around it.`)
    if (!palette.has(cell.State)) {
      if (palette.size >= 65535) throw large
      palette.set(cell.State,palette.size)
    }
    data[i] = palette.get(cell.State)!
  }
  if (!data.some(Boolean)) throw invalid
  // Recompute after overlays, never persist derived barriers in the editable plan.
  for (let i = 0; i < intent.length; i++) {
    if (intent[i] !== 1) continue
    const x = i % w, z = Math.floor(i / w) % d
    if (!x || x === w - 1 || !z || z === d - 1 || i < w * d)
      throw Error('Leave one block below and around suspended fluids for containment.')
    for (const n of [i - w * d, i - 1, i + 1, i - w, i + w]) {
      if (data[n] || intent[n] === 2) continue
      if (!palette.has('barrier')) {
        if (palette.size >= 65535) throw large
        palette.set('barrier', palette.size)
      }
      data[n] = palette.get('barrier')!
    }
  }
  if (draft) {
    if (retained.length <= base.length) throw invalid
    plan.ops = retained
  }
  if (!ops.length) prior = data
  pairChests(data, palette, w, d)
  // Remember derived hinges for recompilation without rewriting the editable operations.
  const pairDoors = generated || (raw as Plan).pairedDoors === true || previous?.pairedDoors === true
  if (resolvePlacement(data, palette, w, d, draft, saved?.cells, pairDoors)) plan.pairedDoors = true
  // Test the resolved grid (including generated door halves) without changing export data.
  const request = previous?.circuitIntent && !circuitText?.startsWith(previous.circuitIntent)
    ? [previous.circuitIntent, circuitText].filter(Boolean).join('\n')
    : circuitText ?? previous?.circuitIntent ?? (!generated && typeof (raw as Plan).circuitIntent === 'string' ? (raw as Plan).circuitIntent! : '')
  const rules = contract(request)
  if (rules.required) plan.circuitIntent = request
  const names = [...palette.keys()].map(s => s.split('[')[0])
  let stock: Map<number, Inventory>
  try {
    stock = inventories(changes ?? [], size, i => names[data[i]],
      previous?.inventories, i => prior ? names[prior[i]] : '')
  } catch (error) {
    if (!rules.sorter) throw error
    throw new CircuitError(`Sorter inventory mismatch: ${String(error)}. Keep every stocked hopper and chest at its inventory position.`)
  }
  if (stock.size) plan.inventories = [...stock.values()]
  const report = !draft && (rules.required || requirePiston || [...palette.keys()].some(s => /^(redstone_lamp|piston|sticky_piston|lever|\w+_button|\w+_pressure_plate)(\[|$)/.test(s)))
    ? checkCircuit({ width: w, length: d, ids: data, inventories: stock, palette: [...palette.keys()] }, rules, requirePiston) : undefined
  // Only the final cells own entities: later edits may have removed or moved them.
  const configs = settings(entities ?? [],previous?.entities ?? [],size,data,prior,names)
  if (configs.size) plan.entities = [...configs.values()]
  const kinds = names.map(entityKind), states = [...palette.keys()]
  const blockEntities = []
  if (saved) for (const entry of entities ?? []) {
    const [x,y,z] = entry.pos
    if (saved.cells.has(x+w*(z+d*y))) throw Error(`Protected imported data at (${entry.pos}).`)
  }
  if (saved) for (const [i,cell] of saved.cells) {
    if (states[data[i]] !== cell.State || configs.has(i) || stock.has(i)) throw Error(`Protected imported data at (${cell.Pos}).`)
  }
  if (saved?.cells.size || kinds.some(Boolean)) {
    for (let i = 0; i < data.length; i++) {
      const cell = saved?.cells.get(i)
      if (cell) {
        if (cell.Record) blockEntities.push(cell.Record)
        if (blockEntities.length > 16384) throw large
        continue
      }
      const kind = kinds[data[i]]
      if (!kind) continue
      if (blockEntities.length >= 16384) throw large
      const Pos = new Int32Array([i % w, Math.floor(i / (w * d)), Math.floor(i / w) % d])
      const config = configs.get(i), inv = stock.get(i)
      const Data = tags(kind,inv,config)
      blockEntities.push({Id:'minecraft:'+kind, Pos, Data})
      const fields: Record<string,boolean> = {}
      if (kind === 'jukebox' && (config?.disc || states[data[i]].includes('has_record='))) fields.has_record = !!config?.disc
      if (kind === 'lectern') fields.has_book = !!config?.book
      if (config?.burnTime !== undefined) fields.lit = config.burnTime > 0
      if (inv && (kind === 'brewing_stand' || kind === 'chiseled_bookshelf')) {
        const brewing = kind === 'brewing_stand'
        for (let n = 0; n < (brewing ? 3 : 6); n++)
          fields[brewing ? `has_bottle_${n}` : `slot_${n}_occupied`] = inv.items.some(item => item.slot === n)
      }
      if (Object.keys(fields).length) {
        const [name, raw] = states[data[i]].split('[')
        const props = Object.fromEntries(raw?.slice(0,-1).split(',').map(pair => pair.split('=')) ?? [])
        const key = name+'['+Object.entries({...props,...fields}).map(([k,v]) => `${k}=${v}`).sort().join(',')+']'
        if (!palette.has(key)) {
          if (palette.size >= 65535) throw large
          palette.set(key,palette.size)
        }
        data[i] = palette.get(key)!
      }
    }
  }
  const residents = creatures === undefined ? previous?.creatures : creatures
  const grid = {width:w,height:h,length:d,ids:data,palette:[...palette.keys()]}
  if (residents !== undefined) {
    if (!Array.isArray(residents) || residents.length > 256) throw invalid
    plan.creatures = saved ? residents.map(c => {
      if (c.source === undefined || c.source >= saved.archive.Entities.length) return placements([c],grid)[0]
      const {type,x,y,z,yaw,source} = c
      return {type,x,y,z,yaw,source}
    }) : placements(residents,grid)
  }
  const edits = new Map(previous?.moves?.map(m=>[m.source,m]))
  if (moves !== undefined) {
    if (!Array.isArray(moves) || moves.length > 4096) throw invalid
    for (const {source,pos,rotation} of moves) edits.set(source,{source,pos,rotation:rotation ?? edits.get(source)?.rotation})
  }
  if (edits.size) plan.moves = [...edits.values()]
  const actors = saved ? mergeActors(saved.archive.Entities,grid,plan.creatures ?? [],plan.moves ?? []) : plan.creatures?.map(c=>entityTag(c))
  const streaming = data.length > batch
  const root = {
    Schematic: {
      ...(actors?.length ? { Entities: actors } : {}),
      Version: new Int32(3),
      DataVersion: saved?.archive.DataVersion ?? new Int32(3955),
      ...(saved?.archive.Metadata && {Metadata:saved.archive.Metadata}),
      Width: new Int16(w),
      Height: new Int16(h),
      Length: new Int16(d),
      Offset: saved?.archive.Offset ?? new Int32Array([-Math.floor(w / 2), 0, -d]),
      Blocks: {
        Palette: Object.fromEntries(
          [...palette].map(([name, id]) => [name.includes(':') ? name : 'minecraft:' + name, new Int32(id)]),
        ),
        BlockEntities: blockEntities,
        Data: streaming ? new Int8Array() : encodeBlocks(data, palette.size),
      },
    },
  }
  const bytes = streaming
    ? await streamBlocks(await write(root, { rootName: '' }), data, palette.size, batch, signal)
    : await write(root, { rootName: '', compression: 'gzip' })
  return {
    plan, report,
    file: new File([bytes as BlobPart], draft ? 'Voxelume-unfinished.schem' : 'Voxelume.schem', { type: 'application/octet-stream' }),
    reply:
      typeof summary === 'string' && summary.trim()
        ? summary.slice(0, 300)
        : `Built ${size.join(' × ')}`,
  }
}

// Check only the proposed delta. Assembly still validates the complete merged model.
function editIssue(edit: Plan, previous: Plan) {
  if (!Array.isArray(edit.size) || edit.size.length !== 3 ||
      edit.size.some((n, i) => !Number.isInteger(n) || n < previous.size[i]))
    return `Each dimension must be at least the original size [${previous.size}].`
  if (!Array.isArray(edit.ops)) return 'Return an ops array containing only the changes.'
  capacity(edit.size, previous.ops.length + edit.ops.length)
  const bad = edit.ops.findIndex(op => !validOperation(op, edit.size))
  if (bad !== -1) return `Edit operation ${bad + 1} must be a fill or shell with ordered integer coordinates inside [${edit.size}] (exclusive upper bounds).`
  if (!edit.ops.length && !edit.moves?.length && !edit.entities?.length && !edit.inventories?.length && !Array.isArray(edit.creatures))
    return 'No changes supplied. Return the requested changes, not an empty plan.'
}

export async function generate(
  turns: Turn[],
  text: string,
  references: string[],
  signal: AbortSignal,
  previous: Plan | undefined,
  update: (info: Activity) => void,
  draft?: (plan: Plan, reset?: boolean) => void,
  checkpoint: Checkpoint = { pages: [] },
  request: PlanRequest = requestPlan,
  checked?: () => void,
  replace?: Parameters<typeof compile>[2],
) {
  const user = (text: string, references: string[]) => ({
    role: 'user',
    content: [
      { type: 'text', text: text || 'Build from these references.' },
      ...references.map((url) => url.startsWith('data:video/')
        ? { type: 'video_url', video_url: { url } }
        : { type: 'image_url', image_url: { url } }),
    ],
  })
  const imported = previous && await importContext(previous)
  const current = previous ? `Current plan: ${JSON.stringify({...context(previous),imported})}\nUse global size [${previous.size}] unless expanding. Return only new ops in global coordinates, not a replacement model. Apply only this change: ` : ''
  return stages(text, previous, checkpoint, signal, async (instruction, label, stream) => {
    const planning = label === 'Planning sections'
    const messages = [
      { role: 'system', content: planning ? instruction : prompt + `
Block settings also support backColor/backGlowing for signs, lastSlot for shelves, cookingTimes/cookingTotals (4 integers each) for campfires, sherds (4 pottery item IDs) for pots, disc for jukeboxes, primary/secondary for beacons, outputSignal for comparators, lastVibration for sensors. Use unprefixed Minecraft IDs.
Never change protectedCells or return raw NBT. Preserve creature source IDs. To reposition imported non-creature actors use moves:[{"source":0,"pos":[1.5,1,2.5]}] with absolute positions, whole-block displacement for wall art; optional rotation 0-7 for item frames. Leave other actors untouched.
Optional top-level creatures:[{"type":"cow","x":2.5,"y":1,"z":3.5,"yaw":0}] for standalone living subjects only. Allowed: ${species.join(', ')}. One entry per individual, max 256. Match counts, spacing and relationships to doors, paths, rooms and pens. Feet at block centers horizontally, y on floor top, clear headroom. Yaw degrees south +Z 0, west 90, north 180, east -90. For refinements omit creatures to preserve; when changing them return the complete updated list including unaffected individuals, [] clears; ops:[] allowed for creature-only edits. Sculptures use block ops; spawners use block entities, never standalone creatures unless separately requested.
${instruction}` },
      ...turns.flatMap((t) => [user(t.text, t.references), { role: 'assistant', content: t.reply }]),
      user(
        current +
          (text || (previous ? 'Adapt to the new references.' : '')),
        references,
      ),
    ]
    for (let attempt = 0; ; attempt++) {
      const result = await request(messages, signal, info => update(label ? {...info, stage:label} : info), label ? stream : draft, planning)
      signal.throwIfAborted()
      if (!result || typeof result !== 'object') return result
      if ('preserved' in result) throw Error('Unexpected import data from provider.')
      // Correct only the material before page validation, never replace accepted pages.
      if (replace && 'section' in result && Array.isArray(result.ops)) {
        for (const op of result.ops) {
          if (!Array.isArray(op) || op.length !== 8 || typeof op[1] !== 'string') continue
          const block = op[1]
          if (blockState(block) || /^floating_(water|lava)$/.test(block) || !replaceable(block)) continue
          op[1] = await replace(block, blocks)
        }
      }
      if (!previous || label || 'sections' in result || 'section' in result || ('more' in result && result.more)) return result
      // An omitted size means no resize, never infer an expansion or override an explicit size.
      const edit = result.size === undefined ? { ...result, size: previous.size.slice() } : result
      const issue = editIssue(edit, previous)
      if (!issue) return edit
      if (attempt) throw Error(`Invalid edit: ${issue} The saved build is unchanged.`)
      update({ characters: 0, stage: 'Correcting edit', detail: issue })
      messages[0].content += `\nCorrect the rejected edit: ${issue} Regenerate the requested delta from the unchanged original.`
    }
  }, update, block => !!blockState(block) || /^floating_(water|lava)$/.test(block), draft, checked)
}

export type PlanRequest = (messages: unknown[], signal: AbortSignal, update: (info: Activity) => void,
  draft?: (plan: Plan) => void, planning?: boolean) => Promise<Plan>

async function requestPlan(messages: unknown[], signal: AbortSignal, update:(info:Activity)=>void, draft?: (plan:Plan)=>void, planning = false) {
  signal.throwIfAborted()
  const response = await fetch('/api/generate', {
    method: 'POST',
    signal,
    redirect: 'error',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson',
      ...(planning ? { 'X-Voxelume-Phase': 'outline' } : {}) },
    body: JSON.stringify({ messages }),
  }).catch(() => {
    throw Error('Cannot reach the Voxelume server. Check your connection and retry.')
  })
  return consumePlan(response, update, draft)
}

export async function consumePlan(response: Response, update: (info: Activity) => void, draft?: (plan: Plan) => void, signal?: AbortSignal) {
  if (!response.ok) {
    const result = await response.json().catch(() => null)
    throw Error(result?.error || `Voxelume server error ${response.status}. Check the server and retry.`)
  }
  let content = ''
  if (response.body && response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const ops: Op[] = []
    for await (const line of lines(response.body, 8 * 1024 * 1024)) {
      signal?.throwIfAborted()
      const event = JSON.parse(line)
      if (event.error) throw Error(event.error)
      if (event.keepalive) update({ characters: 0, keepalive: true })
      if (event.connected) update({ characters: 0 })
      if (event.progress) update(event.progress)
      if (draft && Array.isArray(event.ops)) {
        for (const op of event.ops) ops.push(op)
        draft({ size: event.size, ops })
      }
      if (event.content) content = event.content
    }
    if (!content) throw Error('Connection interrupted. Retry the build.')
  } else {
    content = (await response.json()).content
  }
  let result: Plan
  try {
    result = JSON.parse(
      content
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    )
  } catch {
    throw Error('Incomplete JSON plan.')
  }
  return result
}

// Data is the last TAG_Byte_Array, followed by three TAG_End markers.
async function streamBlocks(header: Uint8Array, ids: Uint16Array, count: number, batch: number, signal?: AbortSignal) {
  const end = header.length - 3
  if (new TextDecoder().decode(header.subarray(end-8,end-4)) !== 'Data') throw Error('Unexpected Sponge header layout.')
  let length = ids.length
  if (count > 128) for (const id of ids) length += Number(id >= 128) + Number(id >= 16384)
  new DataView(header.buffer, header.byteOffset).setInt32(end-4, length)
  let offset = 0
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) { controller.enqueue(header.slice(0,end)) },
    pull(controller) {
      signal?.throwIfAborted()
      if (offset >= ids.length) {
        controller.enqueue(header.slice(end))
        controller.close()
        return
      }
      const chunk = encodeBlocks(ids.subarray(offset, offset+batch), count)
      controller.enqueue(new Uint8Array(chunk.buffer as ArrayBuffer, chunk.byteOffset, chunk.length))
      offset += batch
    },
  })
  return new Response(stream.pipeThrough(new CompressionStream('gzip'))).blob()
}
