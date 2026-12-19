import { pairChests } from './chests.ts'
import { entityData, inventories, type Inventory } from './inventories.ts'
import { circuit, CircuitError } from './circuit.ts'
import { lines, type Activity } from './plan-stream.ts'
import { Int16, Int32, write } from 'nbtify'

export interface Turn {
  text: string
  references: string[]
  reply: string
}

const blocks =
  `air stone stone_bricks cobblestone mossy_cobblestone smooth_stone andesite polished_andesite
  bricks granite polished_diorite sandstone smooth_sandstone red_sandstone quartz_block smooth_quartz quartz_pillar
  blackstone polished_blackstone_bricks deepslate_tiles deepslate_bricks dark_prismarine prismarine sea_lantern
  glowstone glass tinted_glass iron_block gold_block copper_block waxed_oxidized_copper terracotta dirt grass_block
  lantern iron_bars glass_pane moss_block mossy_stone_bricks cracked_stone_bricks polished_granite diorite
  sand gravel water lava snow_block packed_ice bookshelf crafting_table chest barrel furnace blast_furnace smoker obsidian`.split(/\s+/)
for (const wood of [
  'oak',
  'spruce',
  'birch',
  'dark_oak',
  'cherry',
  'acacia',
  'jungle',
  'mangrove',
]) {
  blocks.push(
    `${wood}_planks`,
    `${wood}_log`,
    `stripped_${wood}_log`,
    `${wood}_leaves[persistent=true]`,
  )
}
for (const color of 'white light_gray gray black brown red orange yellow lime green cyan light_blue blue purple magenta pink'.split(
  ' ',
)) {
  blocks.push(`${color}_concrete`, `${color}_stained_glass`, `${color}_wool`, `${color}_terracotta`)
}
for (const material of ['oak', 'spruce', 'birch', 'dark_oak', 'cherry', 'acacia', 'jungle', 'mangrove',
  'stone', 'cobblestone', 'brick', 'stone_brick', 'quartz', 'deepslate_brick', 'deepslate_tile']) {
  blocks.push(`${material}_slab`)
  for (const facing of ['north', 'south', 'east', 'west'])
    blocks.push(`${material}_stairs[facing=${facing}]`)
}
// Accept additional Java states only for known materials and properties.
const facing = ['north','south','east','west'], bool = ['false','true'], link = ['none','side','up']
// Keep legacy plans readable without offering their components to the generator.
const circuitBlocks = new Set(['lever', 'stone_button', 'stone_pressure_plate', 'redstone_wire',
  'redstone_block', 'redstone_torch', 'repeater', 'comparator', 'waxed_copper_bulb',
  'redstone_lamp', 'piston', 'sticky_piston', 'piston_head'])
const materials = new Set([...blocks.map(block => block.split('[')[0]), ...circuitBlocks])
export const mechanismNotice = 'Redstone and piston builds are temporarily unavailable. Try a static design instead.'

function staticOperation(op: Op) {
  if (!Array.isArray(op) || typeof op[1] !== 'string') return true // Validated by compile.
  const name = op[1].trim().toLowerCase().replace(/^minecraft:/, '').split('[')[0].trim()
  return !circuitBlocks.has(name) && !/piston|redstone|button|pressure_plate|observer|command_block|copper_bulb/.test(name)
}
const wet = { waterlogged: ['true', 'false'] }
const rules: [RegExp, Record<string, string[]>][] = [
  [/^chest$/, { ...wet, facing, type: ['single', 'left', 'right'] }],
  [/^barrel$/, { facing: [...facing, 'up', 'down'], open: bool }],
  [/^(furnace|blast_furnace|smoker)$/, { facing, lit: bool }],
  [/^(lever|stone_button)$/, { facing, face:['wall','floor','ceiling'], powered:bool }],
  [/^stone_pressure_plate$/, { powered:bool }],
  [/^redstone_wire$/, { east:link,west:link,north:link,south:link,power:Array.from({length:16},(_,i)=>String(i)) }],
  [/^repeater$/, {facing, delay:['1','2','3','4'],locked:['false'],powered:bool}],
  [/^comparator$/, {facing,mode:['compare'],powered:bool}],
  [/^(sticky_)?piston$/, {facing:[...facing,'up','down'],extended:bool}],
  [/^piston_head$/, {facing:[...facing,'up','down'],short:['false'],type:['sticky','normal']}],
  [/^waxed_copper_bulb$/, {lit:bool,powered:bool}],
  [/^redstone_(torch|lamp)$/, {lit:bool}],
  [/^(water|lava)$/, { level: Array.from({ length: 16 }, (_, i) => String(i)) }],
  [/_stairs$/, { ...wet, facing: ['north', 'east', 'south', 'west'], half: ['top', 'bottom'],
    shape: ['straight', 'inner_left', 'inner_right', 'outer_left', 'outer_right'] }],
  [/_slab$/, { ...wet, type: ['bottom', 'top', 'double'] }],
  [/_leaves$/, { ...wet, persistent: ['true', 'false'], distance: '1234567'.split('') }],
  [/(_log|^quartz_pillar)$/, { axis: ['x', 'y', 'z'] }],
  [/^lantern$/, { ...wet, hanging: ['true', 'false'] }],
  [/^grass_block$/, { snowy: ['true', 'false'] }],
]

function blockState(input: string) {
  const state = input.trim().toLowerCase().replace(/^minecraft:/, '')
  const match = /^([a-z0-9_]+)(?:\[([^\[\]]+)\])?$/.exec(state)
  if (!match || !materials.has(match[1])) return
  const [, name, properties] = match
  const allowed = rules.find(([pattern]) => pattern.test(name))?.[1]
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

Return ONLY a JSON object with summary (short description), size ([width,height,depth]) and ops (nonempty array of ordered operations). Y is up; front faces +Z.
Each operation is [kind,block,x1,y1,z1,x2,y2,z2] with inclusive integer coordinates from min to max inside the zero-based size. Use "fill" for a solid cuboid or single block, "shell" for its six outer faces. Later operations overwrite earlier ones. Use air to carve. Leave at least one non-air block.
Limits: 1–192 blocks per axis, width × height × depth at most 2,000,000 cells, 1,200 operations total. For refinements send ONLY new operations to overlay the previous plan. Preserve unaffected parts and keep size unchanged or expand it.
Use real water and lava sources, not glass, wool or magma substitutes. For rivers, waterfalls, lava falls, fountains and natural pools use water or lava, leave the flow path clear and include terrain and room for flow. For decorative suspended fluids ONLY, use floating_water or floating_lava per operation (exported as real sources with invisible side and bottom barriers). Reserve one cell of clearance below and around them. Use explicit air cuts for intentional outlets. Mix these independently within a build.
For furnished interiors use real crafting_table, chest, barrel, furnace, blast_furnace and smoker blocks where appropriate. Face fronts into the room (e.g. furnace[facing=south], toward +Z). Leave clearance above chests. Two adjacent same-facing chests side by side pair automatically; use type=single to keep separate. For stocked containers add an optional top-level inventories array, e.g. [{"pos":[1,1,2],"name":"Supplies","items":[{"slot":0,"id":"bread","count":6,"name":"Rations"}]}]. Use real Java item IDs and legal stack sizes. Names optional. Slots 0–26 per chest half or barrel, 0–2 for furnaces and smokers (input, fuel, output). Only include changed inventories on edits; items:[] empties one.
Generate static structures only. Do not add redstone, pistons or powered mechanisms. If requested, omit them and explain the limitation in the summary.
Use ONLY these exact block strings (Java properties allowed): floating_water floating_lava ${blocks.join(' ')}`

type Op = ['fill' | 'shell', string, number, number, number, number, number, number]
export interface Plan {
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
  const { size, ops, summary, inventories: changes } = raw as Plan & { summary?: string }
  if (
    !Array.isArray(size) ||
    size.length !== 3 ||
    !Array.isArray(ops) ||
    (!ops.length && !(previous && changes?.length)) ||
    size.some((v, i) => !Number.isInteger(v) || v < (previous?.size[i] ?? 1))
  )
    throw invalid
  const [w, h, d] = size
  const base = previous?.ops ?? []
  const plan: Plan = { size, ops: [...base, ...(draft ? ops.slice(0, 1200 - base.length) : ops)] }
  const requirements = (raw as Plan).requirements ?? previous?.requirements
  if (typeof requirements === 'string') plan.requirements = requirements.slice(-4000)
  if (Math.max(...size) > 192 || w * h * d > 2_000_000 || plan.ops.length > 1200) throw large
  const data = new Int8Array(w * h * d)
  const palette = new Map([['air', 0]])
  const intent = new Uint8Array(data.length) // 1: suspended, 2: explicit opening
  let budget = 16_000_000
  const replacements = new Map<string, string>()
  const retained: Plan['ops'] = []
  let prior: Int8Array | undefined
  for (const [index, op] of plan.ops.entries()) {
    if (index === base.length && previous?.inventories?.length) prior = data.slice()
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
    if (optional && ((!palette.has(state) && palette.size >= 128) || volume > budget)) continue
    if (draft) retained.push(plan.ops[index])
    if (!palette.has(state)) palette.set(state, palette.size)
    const id = palette.get(state)!
    // Palette stays within Sponge's single-byte VarInt range.
    budget -= volume
    if (budget < 0 || id >= 128) throw large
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
        if (palette.size >= 128) throw large
        palette.set('barrier', palette.size)
      }
      data[n] = palette.get('barrier')!
    }
  }
  if (draft) {
    if (retained.length <= base.length) throw invalid
    plan.ops = retained
  } else if (requirePiston || [...palette.keys()].some(s => /redstone|piston|button|pressure_plate|lever|repeater|comparator|copper_bulb/.test(s))) {
    const network = circuit({ width: w, length: d, ids: Uint16Array.from(data), palette: [...palette.keys()] })
    if (!network) throw new CircuitError('Circuit was overwritten. Leave the mechanism clear.')
    if (requirePiston && !network.outputs.some(i => network.name(i).endsWith('piston')))
      throw new CircuitError('Repair removed the piston mechanism. Restore functional pistons.')
    network.validate()
  }
  if (!ops.length) prior = data
  pairChests(data, palette, w, d)
  const names = [...palette.keys()].map(s => s.split('[')[0])
  const stock = inventories(changes ?? [], size, i => names[data[i]],
    previous?.inventories, i => prior ? names[prior[i]] : '')
  if (stock.size) plan.inventories = [...stock.values()]
  // Only the final cells own entities: later edits may have removed or moved them.
  const entityIds = [...palette.keys()].map(state => {
    const name = state.split('[')[0]
    return /^(chest|barrel|furnace|blast_furnace|smoker)$/.test(name) ? 'minecraft:' + name : null
  })
  const blockEntities = []
  if (entityIds.some(Boolean)) {
    for (let i = 0; i < data.length; i++) {
      const Id = entityIds[data[i]]
      if (!Id) continue
      // Bound NBT allocation even for a room-sized fill of containers.
      if (blockEntities.length >= 16384) throw large
      const Pos = new Int32Array([i % w, Math.floor(i / (w * d)), Math.floor(i / w) % d])
      blockEntities.push({ Id, Pos, Data: entityData(stock.get(i)) })
    }
  }
  const bytes = await write(
    {
      Schematic: {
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
          Data: data,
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
    { role: 'system', content: prompt },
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
        ops.push(...event.ops.filter(staticOperation))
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
  if (Array.isArray(result?.ops) && !result.ops.every(staticOperation)) {
    // Keep useful work recoverable even if the provider ignored the block list.
    const ops = result.ops.filter(staticOperation)
    if (ops.length) draft?.({ ...result, ops })
    throw Error(mechanismNotice)
  }
  return result
}
