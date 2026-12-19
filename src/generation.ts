import { placements, entityTag, species, type Creature } from './creatures.ts'
import { resolvePlacement, encodeBlocks } from './buildings.ts'
import { pairChests } from './chests.ts'
import { registry } from './java-registry.ts'
import { entityKind, settings, tags, type Settings } from './entities.ts'
import { inventories, type Inventory } from './inventories.ts'
import { circuit, CircuitError } from './circuit.ts'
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

function blockState(input: string) {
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
  if (name.endsWith('_leaves') && !values.has('persistent')) values.set('persistent', 'true')
  if (name.endsWith('_stairs') && !values.has('facing')) values.set('facing', 'north')
  const fields = [...values].map(([key, value]) => `${key}=${value}`).sort()
  return fields.length ? `${name}[${fields.join(',')}]` : name
}

const prompt = `Create a Minecraft Java WorldEdit schematic of the requested subject from text, reference images or videos. Build the subject itself, not a building themed after it, unless requested.
Any subject and scale are welcome: tiny props, characters, creatures, sculptures, vehicles, trees, terrain, buildings, or entire scenes. These are examples, not a list of restrictions.
Match the requested dimensions and proportions. If no size is given, choose a scale that captures the defining features without unnecessary bulk or empty space. Keep miniatures simple and recognizable. For large builds, establish the main forms with broad fills, then layer in details. If the request exceeds the limits below, scale it down proportionally and note the change in the summary.
Default to a full 3D form with a recognizable silhouette, colors and details from multiple angles. Infer unseen sides from the references and description. Honor flat designs such as pixel art or signs when requested. Add walkable interiors, entrances, stairs, lighting and headroom only where appropriate to the subject and scale. Do not add an unrelated base or backdrop.

Return ONLY a JSON object with summary (short description), size ([width,height,depth]) and ops (array of ordered operations, nonempty for a new build). Y is up; front faces +Z.
Each operation is [kind,block,x1,y1,z1,x2,y2,z2] with inclusive integer coordinates from min to max inside the zero-based size. Use "fill" for a solid cuboid or single block, "shell" for its six outer faces. Later operations overwrite earlier ones. Use air to carve. Leave at least one non-air block.
Limits: 1–192 blocks per axis, width × height × depth at most 2,000,000 cells, 1,200 operations total. For refinements send ONLY new operations to overlay the previous plan. Preserve unaffected parts and keep size unchanged or expand it.
Use real water and lava sources, not glass, wool or magma substitutes. For rivers, waterfalls, lava falls, fountains and natural pools use water or lava, leave the flow path clear and include terrain and room for flow. For decorative suspended fluids ONLY, use floating_water or floating_lava per operation (exported as real sources with invisible side and bottom barriers). Reserve one cell of clearance below and around them. Use explicit air cuts for intentional outlets. Mix these independently within a build.
For furnished interiors use real crafting_table, chest, barrel, furnace, blast_furnace and smoker blocks where appropriate. Face fronts into the room (e.g. furnace[facing=south], toward +Z). Leave clearance above chests. Two adjacent same-facing chests side by side pair automatically; use type=single to keep separate. For stocked containers add an optional top-level inventories array, e.g. [{"pos":[1,1,2],"name":"Supplies","items":[{"slot":0,"id":"bread","count":6,"name":"Rations"}]}]. Use real Java item IDs and legal stack sizes. Names optional. Slots 0–26 per chest half or barrel, 0–2 for furnaces and smokers (input, fuel, output). Only include changed inventories on edits; items:[] empties one.
Trapped chests pair only with trapped chests. Shulker boxes hold slots 0–26, never other shulkers. Ender chests are personal; never stock them.
Carve two clear cells for each door and bed. Place only the lower door (oak_door[facing=south,hinge=left]) or bed foot (red_bed[facing=north], head extends toward -Z). Use open=true for open doors, trapdoors or gates. Put ladders and wall torches facing away from solid backing. Place torches and lanterns on supports or use lantern[hanging=true] directly below a ceiling. Fence, pane, wall connections and stair corners are automatic; stair facing points uphill.
Use real Java 1.21.1 workstations and crops on suitable soil. Support rails from below; specify shape for junctions and slopes. Use redstone only when requested. For interactive previews connect floor-mounted lever, stone_button or stone_pressure_plate to redstone_lamp or piston via supported redstone_wire and repeaters. Other machinery exports for Minecraft, not simulation.
Inventory slots: hopper 0–4, brewing_stand 0–2 one bottle/potion each, 3 ingredient, 4 blaze_powder, dispenser/dropper/crafter 0–8, chiseled_bookshelf 0–5 (one book per slot). written_book items require book:{title,author,pages:[plain strings]}.
Optional top-level entities array: one object per configured cell, never raw NBT. Examples by block: sign {"pos":[1,2,3],"front":["Welcome"],"back":[],"color":"black","glowing":true,"waxed":false}, banner {"pos":[2,2,3],"patterns":[{"pattern":"cross","color":"white"}]}, lectern {"pos":[3,1,2],"book":{"title":"Guide","author":"Builder","pages":["Welcome"]},"page":0}. Also use pos plus furnace burnTime/cookTime/cookTimeTotal in ticks, brewing_stand fuel/brewTime, hopper cooldown, crafter disabledSlots:[0,1], spawner mob (e.g. zombie) and delay. Only send changed records; pos alone clears configuration.
Use ONLY these exact block strings (Java properties allowed): floating_water floating_lava ${blocks.join(' ')}`

type Op = ['fill' | 'shell', string, number, number, number, number, number, number]
export interface Plan {
  creatures?: Creature[]
  entities?: Settings[]
  inventories?: Inventory[]
  requirements?: string
  size: number[]
  ops: Op[]
}

export async function compile(raw: unknown, previous?: Plan,
  replace?: (block: string, choices: readonly string[]) => Promise<string>,
  requirePiston = false,
) {
  return assemblePlan(raw, previous, replace, requirePiston, false)
}

// Only recovery can produce an unfinished file. Never use this path for library saves.
export function recoverDraft(raw: Plan, previous?: Plan) {
  return assemblePlan(raw, previous, undefined, false, true)
}

async function assemblePlan(raw: unknown, previous: Plan | undefined,
  replace: ((block: string, choices: readonly string[]) => Promise<string>) | undefined,
  requirePiston: boolean, draft: boolean,
) {
  const invalid = Error(
    'Invalid structure plan. Retry with a simpler design.',
  )
  const large = Error('Plan too large. Request a smaller build or start a new conversation.')
  if (!raw || typeof raw !== 'object') throw invalid
  const { size, ops, summary, creatures, entities, inventories: changes } = raw as Plan & { summary?: string }
  if (
    !Array.isArray(size) ||
    size.length !== 3 ||
    !Array.isArray(ops) ||
    (!ops.length && !(previous && (changes?.length || entities?.length || Array.isArray(creatures)))) ||
    size.some((v, i) => !Number.isInteger(v) || v < (previous?.size[i] ?? 1))
  )
    throw invalid
  const [w, h, d] = size
  const base = previous?.ops ?? []
  const plan: Plan = { size, ops: [...base, ...(draft ? ops.slice(0, 1200 - base.length) : ops)] }
  const requirements = (raw as Plan).requirements ?? previous?.requirements
  if (typeof requirements === 'string') plan.requirements = requirements.slice(-4000)
  if (Math.max(...size) > 192 || w * h * d > 2_000_000 || plan.ops.length > 1200) throw large
  const data = new Uint16Array(w * h * d)
  const palette = new Map([['air', 0]])
  const intent = new Uint8Array(data.length) // 1: suspended, 2: explicit opening
  let budget = 16_000_000
  const replacements = new Map<string, string>()
  const retained: Plan['ops'] = []
  let prior: Uint16Array | undefined
  for (const [index, op] of plan.ops.entries()) {
    if (index === base.length && (previous?.inventories?.length || previous?.entities?.length)) prior = data.slice()
    const optional = draft && index >= base.length
    if (!Array.isArray(op) || op.length !== 8) {
      if (optional) continue
      throw invalid
    }
    const [kind, block, x, y, z, X, Y, Z] = op
    if (
      (kind !== 'fill' && kind !== 'shell') ||
      typeof block !== 'string' || block.length > 160 ||
      !op.slice(2).every(Number.isInteger) ||
      x < 0 ||
      y < 0 ||
      z < 0 ||
      x > X ||
      y > Y ||
      z > Z ||
      X >= w ||
      Y >= h ||
      Z >= d
    ) {
      if (optional) continue
      throw invalid
    }
    const floating = /^floating_(water|lava)$/.exec(block)
    let state = floating?.[1] ?? blockState(block) ?? replacements.get(block)
    if (!state) {
      if (optional) continue
      if (/piston|redstone|repeater|comparator|button|lever|pressure_plate|observer|command_block|copper_bulb/i.test(block))
        throw new CircuitError(`Unsupported circuit state: ${block}. No decorative replacement was made.`)
      if (!/^[a-z0-9_:,= \[\]-]+$/i.test(block) || !block.trim()) throw invalid
      if (!replace) throw Error(`Unsupported block “${block}” in operation ${index + 1}.`)
      state = await replace(block, blocks)
      if (!blocks.includes(state)) throw invalid
      replacements.set(block, state)
    }
    // Keep the exported palette and future refinement context identical.
    if (!floating && block !== state) plan.ops[index] = [kind, state, x, y, z, X, Y, Z]
    const volume = (X - x + 1) * (Y - y + 1) * (Z - z + 1)
    if (optional && ((!palette.has(state) && palette.size >= 65535) || volume > budget)) continue
    if (draft) retained.push(plan.ops[index])
    if (!palette.has(state)) palette.set(state, palette.size)
    const id = palette.get(state)!
    // Palette stays within Sponge's single-byte VarInt range.
    budget -= volume
    if (budget < 0 || id >= 65535) throw large
    for (let j = y; j <= Y; j++)
      for (let k = z; k <= Z; k++)
        for (let i = x; i <= X; i++) {
          if (kind === 'fill' || j === y || j === Y || k === z || k === Z || i === x || i === X) {
            const cell = i + w * (k + d * j)
            data[cell] = id
            intent[cell] = floating ? 1 : id === 0 ? 2 : 0
          }
        }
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
  } else if (requirePiston || [...palette.keys()].some(s => /^(redstone_lamp|piston|sticky_piston)(\[|$)/.test(s))) {
    const network = circuit({ width: w, length: d, ids: data.slice(), palette: [...palette.keys()] })
    if (requirePiston && !network?.outputs.some(i => network.name(i).endsWith('piston')))
      throw new CircuitError('Repair removed the piston mechanism. Restore functional pistons.')
    if (network && (requirePiston || network.controls.length && network.outputs.length)) network.validate()
  }
  if (!ops.length) prior = data
  pairChests(data, palette, w, d)
  resolvePlacement(data, palette, w, d, !!draft)
  const names = [...palette.keys()].map(s => s.split('[')[0])
  const stock = inventories(changes ?? [], size, i => names[data[i]],
    previous?.inventories, i => prior ? names[prior[i]] : '')
  if (stock.size) plan.inventories = [...stock.values()]
  // Only the final cells own entities: later edits may have removed or moved them.
  const configs = settings(entities ?? [],previous?.entities ?? [],size,data,prior,names)
  if (configs.size) plan.entities = [...configs.values()]
  const kinds = names.map(entityKind), states = [...palette.keys()]
  const blockEntities = []
  if (kinds.some(Boolean)) {
    for (let i = 0; i < data.length; i++) {
      const kind = kinds[data[i]]
      if (!kind) continue
      if (blockEntities.length >= 16384) throw large
      const Pos = new Int32Array([i % w, Math.floor(i / (w * d)), Math.floor(i / w) % d])
      const config = configs.get(i), inv = stock.get(i)
      const Data = tags(kind,inv,config)
      blockEntities.push({Id:'minecraft:'+kind, Pos, Data})
      const fields: Record<string,boolean> = {}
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
  if (residents !== undefined) plan.creatures = placements(residents, {width:w,height:h,length:d,ids:data,palette:[...palette.keys()]})
  const bytes = await write(
    {
      Schematic: {
        ...(plan.creatures?.length ? { Entities: plan.creatures.map(c => entityTag(c)) } : {}),
        Version: new Int32(3),
        DataVersion: new Int32(3955),
        Width: new Int16(w),
        Height: new Int16(h),
        Length: new Int16(d),
        Offset: new Int32Array([-Math.floor(w / 2), 0, -d]),
        Blocks: {
          Palette: Object.fromEntries(
            [...palette].map(([name, id]) => ['minecraft:' + name, new Int32(id)]),
          ),
          Data: encodeBlocks(data, palette.size),
          BlockEntities: blockEntities,
        },
      },
    },
    { rootName: '', compression: 'gzip' },
  )
  return {
    plan,
    file: new File([new Uint8Array(bytes)], draft ? 'Voxelume-unfinished.schem' : 'Voxelume.schem', { type: 'application/octet-stream' }),
    reply:
      typeof summary === 'string' && summary.trim()
        ? summary.slice(0, 300)
        : `Built ${size.join(' × ')}`,
  }
}

export async function generate(
  turns: Turn[],
  text: string,
  references: string[],
  signal: AbortSignal,
  previous: Plan | undefined,
  update: (info: Activity) => void,
  draft?: (plan: Plan) => void,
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
  const messages = [
    { role: 'system', content: prompt + `
Optional top-level creatures:[{"type":"cow","x":2.5,"y":1,"z":3.5,"yaw":0}] for standalone living subjects only. Allowed: ${species.join(', ')}. One entry per individual, max 256. Match counts, spacing and relationships to doors, paths, rooms and pens. Feet at block centers horizontally, y on floor top, clear headroom. Yaw degrees south +Z 0, west 90, north 180, east -90. For refinements omit creatures to preserve; when changing them return the complete updated list including unaffected individuals, [] clears; ops:[] allowed for creature-only edits. Sculptures use block ops; spawners use block entities, never standalone creatures unless separately requested.` },
    ...turns.flatMap((t) => [user(t.text, t.references), { role: 'assistant', content: t.reply }]),
    user(
      (previous ? `Current plan: ${JSON.stringify(previous)}\nApply only this change: ` : '') +
        (text || (previous ? 'Adapt to the new references.' : '')),
      references,
    ),
  ]
  const response = await fetch('/api/generate', {
    method: 'POST',
    signal,
    redirect: 'error',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
    body: JSON.stringify({ messages }),
  }).catch(() => {
    throw Error('Cannot reach the Voxelume server. Check your connection and retry.')
  })
  if (!response.ok) {
    const result = await response.json().catch(() => null)
    throw Error(result?.error || `Voxelume server error ${response.status}. Check the server and retry.`)
  }
  let content = ''
  if (response.body && response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const ops: Op[] = []
    for await (const line of lines(response.body, 8 * 1024 * 1024)) {
      const event = JSON.parse(line)
      if (event.error) throw Error(event.error)
      if (event.connected) update({ characters: 0 })
      if (event.progress) update(event.progress)
      if (draft && Array.isArray(event.ops) && ops.length + event.ops.length <= 1200) {
        ops.push(...event.ops)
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
    throw Error('Expected a JSON plan. Try a smaller build.')
  }
  return result
}
