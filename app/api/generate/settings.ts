import type { LookupAddress } from 'node:dns'
import { lookup } from 'node:dns/promises'
import ipaddr from 'ipaddr.js'
import { completionURL } from '../../../src/endpoint.ts'

const defaultEndpoint = 'https://api.openai.com/v1'
const alphaEndpoint = 'https://ai.alpha.insea.io/openai/v1/chat/completions'
const usableKey = (key: string) => key.length > 0 && key.length <= 4096 && /^[\x21-\x7e]+$/.test(key)

export interface ResolvedProvider {
  url: URL
  key: string
  address: LookupAddress
}

function normalize(endpoint: string) {
  try { return completionURL(endpoint) } catch { return undefined }
}

// Resolve once per run before accepting work. Only the worker retains the key and checked address.
export async function resolveProvider(input: unknown): Promise<ResolvedProvider | { error: string; status: number }> {
  if (input === undefined) input = {}
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { status: 400, error: 'Invalid AI provider settings.' }
  const { key, endpoint } = input as Record<string, unknown>
  if ((key !== undefined && (typeof key !== 'string' || key.length > 4096)) ||
      (endpoint !== undefined && (typeof endpoint !== 'string' || endpoint.length > 2048)))
    return { status: 400, error: 'Invalid AI provider settings.' }

  const browserKey = typeof key === 'string' ? key.trim() : ''
  const browserEndpoint = typeof endpoint === 'string' ? endpoint.trim() : ''
  const serverEndpoint = normalize(process.env.VOXELUME_API_ENDPOINT?.trim() || defaultEndpoint)
  const selected = browserEndpoint ? normalize(browserEndpoint) : serverEndpoint
  if (!selected) return { status: browserEndpoint ? 400 : 503, error: 'Invalid API endpoint. Check AI provider settings.' }
  if (browserKey && !usableKey(browserKey)) return { status: 400, error: 'Enter a valid API key in AI provider settings.' }
  if (!browserKey && selected !== serverEndpoint)
    return { status: 503, error: 'Add an API key for this custom endpoint in AI provider settings.' }
  const resolvedKey = browserKey || process.env.VOXELUME_API_KEY?.trim() || ''
  if (!usableKey(resolvedKey)) return { status: 503, error: 'Add an API key in AI provider settings to generate.' }

  const url = new URL(selected)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const trusted = selected === alphaEndpoint || selected === normalize(process.env.VOXELUME_PRIVATE_ENDPOINT?.trim() || '')
  const privateError = { status: 403, error: 'Private providers must be explicitly configured on the Voxelume server.' }
  if (!trusted && url.protocol !== 'https:') return privateError
  try {
    const address = await lookup(host)
    if (!trusted && ipaddr.process(address.address).range() !== 'unicast') return privateError
    return { url, key: resolvedKey, address }
  } catch {
    return { status: 502, error: 'Voxelume could not resolve the provider. Check the endpoint and server network.' }
  }
}
