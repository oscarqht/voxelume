import { providerFetch, providerURL } from './generation.ts'

// Keep provider namespaces and variant suffixes. Only collapse recognizable version
// schemes: numbers in arbitrary IDs may instead indicate different parameter sizes.
function version(id: string) {
  const name = id.toLowerCase()
  const date = name.match(/-(20\d\d-?\d\d-?\d\d)$/)?.[1]
  const base = date ? name.slice(0, -date.length - 1) : name.replace(/-latest$/, '')
  const normalized = base
    .replace(/(^|\/)claude-(\d+)[.-](\d+)-(sonnet|opus|haiku)\b/, '$1claude-$4-$2.$3')
    .replace(/(^|\/)gpt-4o\b/, '$1gpt-4.0')
  const match = normalized.match(
    /^(.*\/)?(gpt-|o|gemini-|claude-(?:sonnet|opus|haiku)-)(\d+)(?:[.-](\d+))?(-.*)?$/,
  )
  const family = match ? `${match[1] ?? ''}${match[2]}${match[5] ?? ''}` : base
  // An undated alias tracks the current release; otherwise use the newest snapshot.
  const rank = [
    Number(match?.[3] ?? 0),
    Number(match?.[4] ?? 0),
    date ? Number(date.replaceAll('-', '')) : Infinity,
  ]
  return { id, family, rank }
}

export function latestModels(data: unknown) {
  const variants = new Map<string, ReturnType<typeof version>>()
  if (!Array.isArray(data)) return []
  for (const row of data) {
    if (typeof row?.id !== 'string' || !row.id.trim()) continue
    const id = row.id.trim()
    const inputs = row.architecture?.input_modalities ?? row.input_modalities
    const outputs = row.architecture?.output_modalities ?? row.output_modalities
    if (Array.isArray(inputs) && !inputs.includes('image')) continue
    if (Array.isArray(outputs) && !outputs.includes('text')) continue
    if (row.capabilities?.vision === false) continue
    if (
      !Array.isArray(inputs) &&
      /(?:^|[-/])(?:embedding[s]?|moderation|tts|whisper|audio|realtime|transcribe|dall-e|gpt-image|sora|codex|babbage|davinci|gpt-3\.5)(?:[-/]|$)/i.test(
        id,
      )
    )
      continue
    const candidate = version(id)
    const current = variants.get(candidate.family)
    const difference = current ? candidate.rank.findIndex((n, i) => n !== current.rank[i]) : -1
    if (!current || (difference >= 0 && candidate.rank[difference] > current.rank[difference]))
      variants.set(candidate.family, candidate)
  }
  return [...variants.values()].sort((a, b) => a.family.localeCompare(b.family)).map((m) => m.id)
}

export async function fetchModels(endpoint: string, key: string, signal: AbortSignal) {
  const url = providerURL(endpoint, 'models')
  const response = await providerFetch(url, {
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    credentials: 'omit',
    redirect: 'manual',
    cache: 'no-store',
    signal,
  }).catch(() => {
    signal.throwIfAborted()
    if (globalThis.navigator?.onLine === false)
      throw Error('Browser is offline. Reconnect and refresh models.')
    const origin = globalThis.location?.origin
    const hint =
      origin === 'null'
        ? 'Open Voxelume from a web server instead of a local file or sandboxed preview.'
        : `Check the API base URL, network and whether the provider allows requests from ${origin || 'this origin'} with the Authorization header.`
    throw Error(`No readable response from ${new URL(url).host} for model discovery. ${hint}`)
  })
  if (response.type === 'opaqueredirect')
    throw Error(
      'The models endpoint redirected. Enter the final API base URL, not a login or dashboard URL.',
    )
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    if (/^invalid api key$/i.test(body?.error?.message ?? ''))
      throw Error(
        'Provider rejected the API key. Enter the raw key without a Bearer prefix, then refresh models.',
      )
    if (response.status === 502)
      throw Error('Gateway unavailable. Check your network or VPN and retry.')
    const hint =
      response.status === 404 || response.status === 405
        ? 'Check the API version path. This provider may not offer GET /models.'
        : 'Check the API key and endpoint.'
    throw Error(`Models request failed (${response.status}). ${hint}`)
  }
  const body = await response.json().catch(() => null)
  signal.throwIfAborted()
  if (!body) throw Error('Expected JSON from /models. Check the API base URL.')
  const ids = latestModels(body?.data ?? body)
  if (!ids.length) throw Error('No compatible models listed.')
  return ids
}
