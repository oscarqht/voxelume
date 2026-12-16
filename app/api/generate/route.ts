import { lookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import ipaddr from 'ipaddr.js'
import { completionURL } from '../../../src/endpoint'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'no-store' }
const error = (status: number, message: string) => Response.json({ error: message }, { status, headers })
class TooLarge extends Error {}

async function readJSON(stream: AsyncIterable<Uint8Array>, limit: number) {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.byteLength
    if (size > limit) throw new TooLarge()
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const hints: Record<number, string> = {
  400: 'Check image, model and high reasoning support or shorten the conversation.',
  401: 'Check the API key.',
  403: 'Check key permissions.',
  404: 'Check the endpoint and model access.',
  413: 'Use smaller images.',
  429: 'Check quota or wait before retrying.',
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && URL.parse(origin)?.host !== request.headers.get('host'))
    return error(403, 'Use the same origin as the Voxelume server.')
  if (!request.body || request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return error(415, 'Expected JSON.')

  let url: URL, key: string, messages: unknown[]
  try {
    const input = await readJSON(request.body, 24 * 1024 * 1024)
    if (typeof input.endpoint !== 'string' || typeof input.key !== 'string' ||
        !Array.isArray(input.messages) || !input.messages.length || /[\r\n]/.test(input.key))
      return error(400, 'Invalid provider settings or conversation.')
    url = new URL(completionURL(input.endpoint))
    key = input.key
    messages = input.messages
  } catch (e) {
    return e instanceof TooLarge ? error(413, hints[413]) : error(400, 'Check the endpoint URL and request format. Use HTTPS or configured localhost.')
  }

  const timeout = AbortSignal.timeout(240_000)
  const signal = AbortSignal.any([request.signal, timeout])
  try {
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const address = await lookup(host)
    const privateEndpoint = process.env.VOXELUME_PRIVATE_ENDPOINT?.trim()
    const trusted = url.href === 'https://ai.alpha.insea.io/openai/v1/chat/completions' ||
      (privateEndpoint && url.href === completionURL(privateEndpoint))
    if (!trusted && (url.protocol !== 'https:' || ipaddr.process(address.address).range() !== 'unicast'))
      return error(403, 'Private providers must be explicitly configured on the Voxelume server.')

    // Pin the checked address while preserving the original Host and TLS certificate checks.
    // Native requests do not follow redirects or forward any incoming browser headers.
    const transport = url.protocol === 'https:' ? https : http
    const upstream = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const req = transport.request(url, {
        method: 'POST', agent: false, signal, family: address.family,
        lookup: (_, __, done) => done(null, address.address, address.family),
        headers: {
          'Content-Type': 'application/json',
          ...(key ? { Authorization: `Bearer ${key}` } : {}),
        },
      }, resolve)
      req.on('error', reject)
      req.end(JSON.stringify({
        model: url.hostname === 'api.openai.com'
          ? process.env.VOXELUME_OPENAI_MODEL || 'gpt-6.3-astra'
          : url.hostname === 'ai.alpha.insea.io'
            ? 'openai::gpt-6.3-astra'
            : process.env.VOXELUME_CUSTOM_MODEL || 'openai::gpt-6.3-astra',
        reasoning_effort: 'high', messages, stream: false,
      }))
    })
    const status = upstream.statusCode ?? 502
    if (status !== 200) {
      upstream.destroy()
      if (status >= 300 && status < 400) return error(502, 'Provider redirected. Enter the final API endpoint.')
      return error(status >= 400 && status <= 599 ? status : 502, `Provider ${status}. ${hints[status] ?? 'Retry or check the provider.'}`)
    }
    const content = (await readJSON(upstream, 4 * 1024 * 1024))?.choices?.[0]?.message?.content
    if (typeof content !== 'string') return error(502, 'Expected a Chat Completions response.')
    return Response.json({ content }, { headers })
  } catch (e) {
    if (timeout.aborted) return error(504, 'Provider timed out. Try a smaller build.')
    if (e instanceof TooLarge) return error(502, 'Provider response too large. Try a smaller build.')
    if (e instanceof SyntaxError) return error(502, 'Provider returned invalid JSON. Check the Chat Completions endpoint.')
    return error(502, 'Voxelume could not reach the provider. Check the endpoint and server network.')
  }
}
