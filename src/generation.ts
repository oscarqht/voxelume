import { Int16, Int32, write } from 'nbtify'

export interface Turn {
  text: string
  images: string[]
  reply: string
}
export interface Provider {
  endpoint: string
  model: string
  effort?: string
  key: string
}

const blocks =
  `air stone stone_bricks cobblestone mossy_cobblestone smooth_stone andesite polished_andesite
  bricks granite polished_diorite sandstone smooth_sandstone red_sandstone quartz_block smooth_quartz quartz_pillar
  blackstone polished_blackstone_bricks deepslate_tiles deepslate_bricks dark_prismarine prismarine sea_lantern
  glowstone glass tinted_glass iron_block gold_block copper_block waxed_oxidized_copper terracotta dirt grass_block
  sand gravel water snow_block packed_ice bookshelf crafting_table obsidian`.split(/\s+/)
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
  blocks.push(`${color}_concrete`, `${color}_stained_glass`)
}
for (const material of ['oak', 'spruce', 'stone_brick', 'quartz', 'deepslate_tile']) {
  blocks.push(`${material}_slab`)
  for (const facing of ['north', 'south', 'east', 'west'])
    blocks.push(`${material}_stairs[facing=${facing}]`)
}
const prompt = `You design Minecraft Java buildings from reference images. Reconstruct a detailed walkable 3D structure, not pixel art. Infer hidden sides and interiors. Preserve proportions, palette, roof silhouette, windows, open entries, floors, stairs, lighting and furniture. Use 3+ blocks of headroom. Front faces +Z, Y up.
Return ONLY JSON: {"summary":"short description","size":[13,7,13],"ops":[["fill","stone",0,0,0,12,0,12],["shell","bricks",1,1,1,11,6,11],["fill","air",5,1,11,7,4,11]]}. size is [width,height,depth]. Each ordered operation [kind,block,x1,y1,z1,x2,y2,z2] paints an inclusive integer cuboid from min to max within zero-based size. shell paints only the six outer faces. Use air to carve. Max 192 per axis, 2 million cells, 1200 operations total. For refinements send ONLY new operations to overlay the previous plan and keep size unchanged or expand it. Use ONLY these exact block strings: ${blocks.join(' ')}`

type Op = ['fill' | 'shell', string, number, number, number, number, number, number]
export interface Plan {
  size: number[]
  ops: Op[]
}

export async function compile(raw: unknown, previous?: Plan) {
  const invalid = Error(
    'Invalid building plan. Retry with a simpler design or a different vision model.',
  )
  const large = Error('Plan too large. Request a smaller build or start a new conversation.')
  if (!raw || typeof raw !== 'object') throw invalid
  const { size, ops, summary } = raw as Plan & { summary?: string }
  if (
    !Array.isArray(size) ||
    size.length !== 3 ||
    !Array.isArray(ops) ||
    !ops.length ||
    size.some((v, i) => !Number.isInteger(v) || v < (previous?.size[i] ?? 2))
  )
    throw invalid
  const [w, h, d] = size
  const plan = { size, ops: [...(previous?.ops ?? []), ...ops] }
  if (Math.max(...size) > 192 || w * h * d > 2_000_000 || plan.ops.length > 1200) throw large
  const data = new Int8Array(w * h * d)
  const palette = new Map([['air', 0]])
  let budget = 16_000_000
  for (const op of plan.ops) {
    if (!Array.isArray(op) || op.length !== 8) throw invalid
    const [kind, block, x, y, z, X, Y, Z] = op
    if (
      (kind !== 'fill' && kind !== 'shell') ||
      typeof block !== 'string' ||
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
    )
      throw invalid
    const state = block.replace(/^minecraft:/, '')
    if (!blocks.includes(state))
      throw Error('Unsupported block. Retry using only the supplied Minecraft palette.')
    if (!palette.has(state)) palette.set(state, palette.size)
    const id = palette.get(state)!
    // Palette stays within Sponge's single-byte VarInt range.
    budget -= (X - x + 1) * (Y - y + 1) * (Z - z + 1)
    if (budget < 0 || id >= 128) throw large
    for (let j = y; j <= Y; j++)
      for (let k = z; k <= Z; k++)
        for (let i = x; i <= X; i++) {
          if (kind === 'fill' || j === y || j === Y || k === z || k === Z || i === x || i === X)
            data[i + w * (k + d * j)] = id
        }
  }
  if (!data.some(Boolean)) throw invalid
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
          BlockEntities: [],
        },
      },
    },
    { rootName: '', compression: 'gzip' },
  )
  return {
    plan,
    file: new File([new Uint8Array(bytes)], 'Voxelume.schem'),
    reply:
      typeof summary === 'string' && summary.trim()
        ? summary.slice(0, 300)
        : `Built ${size.join(' × ')}`,
  }
}

export function completionURL({ endpoint, model }: Provider) {
  if (!model.trim()) throw Error('Enter a vision model identifier in provider settings.')
  return providerURL(endpoint, 'chat/completions')
}

export function providerURL(endpoint: string, resource: 'chat/completions' | 'models') {
  const url = URL.parse(endpoint)
  if (
    !url ||
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    throw Error('Use an HTTPS endpoint or a local HTTP server.')
  url.pathname = url.pathname.replace(/\/+$/, '') || '/v1'
  url.pathname = url.pathname.replace(/\/(?:chat\/completions|models)$/, '') + '/' + resource
  return url.href
}

// A static build may also be hosted locally. Verify the Vite relay is present
// without sending credentials before choosing it instead of the provider URL.
export async function providerFetch(url: string, options: RequestInit) {
  const alpha = 'https://ai.alpha.insea.io/openai/v1/'
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(globalThis.location?.hostname)
  if (local && (url === alpha + 'models' || url === alpha + 'chat/completions')) {
    const prefix = '/__voxelume/alpha/'
    const ready = await fetch(prefix + 'ready', {
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: options.signal,
    }).catch(() => null)
    if (ready?.status === 204 && ready.headers.get('X-Voxelume-Relay') === 'alpha') {
      return fetch(prefix + url.slice(alpha.length), options)
    }
  }
  return fetch(url, options)
}

export async function generate(
  provider: Provider,
  turns: Turn[],
  text: string,
  images: string[],
  signal: AbortSignal,
  previous?: Plan,
) {
  const user = (text: string, images: string[]) => ({
    role: 'user',
    content: [
      { type: 'text', text: text || 'Build from these references.' },
      ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
    ],
  })
  const messages = [
    { role: 'system', content: prompt },
    ...turns.flatMap((t) => [user(t.text, t.images), { role: 'assistant', content: t.reply }]),
    user(
      (previous ? `Current plan: ${JSON.stringify(previous)}\nApply only this change: ` : '') +
        (text || (previous ? 'Adapt to the new references.' : '')),
      images,
    ),
  ]
  const response = await providerFetch(completionURL(provider), {
    method: 'POST',
    signal,
    redirect: 'error',
    credentials: 'omit',
    headers: {
      'Content-Type': 'application/json',
      ...(provider.key ? { Authorization: `Bearer ${provider.key}` } : {}),
    },
    body: JSON.stringify({
      model: provider.model,
      reasoning_effort: provider.effort || undefined,
      messages,
      stream: false,
    }),
  }).catch(() => {
    throw Error('Connection failed. Check the endpoint, network and provider CORS settings.')
  })
  if (!response.ok) {
    const hints: Record<number, string> = {
      400: provider.effort
        ? 'Try Provider default for thinking effort and check vision support.'
        : 'Choose a vision model that accepts image URLs or shorten the conversation.',
      401: 'Check the API key.',
      403: 'Check key permissions.',
      404: 'Check endpoint and model ID.',
      413: 'Use smaller images.',
      429: 'Check quota or wait before retrying.',
    }
    throw Error(
      `Provider ${response.status}. ${hints[response.status] ?? 'Check vision support and retry.'}`,
    )
  }
  try {
    const content = (await response.json()).choices[0].message.content
    return JSON.parse(
      content
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    )
  } catch {
    throw Error('Expected a JSON plan. Try a smaller build or a vision model with longer output.')
  }
}
