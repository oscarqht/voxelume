import { checkFinish, PlanStreamError, providerIdleTimeout, providerTimeout, readPlan } from '../../../src/plan-stream.ts'
import { lookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import ipaddr from 'ipaddr.js'
import { completionURL } from '../../../src/endpoint.ts'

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
  413: 'Use smaller attachments or start a new chat.',
  429: 'Check quota or wait before retrying.',
}

function modelIDs(host: string) {
  const plain = 'gpt-6.3-astra'
  const qualified = `openai::${plain}`
  return host === 'api.openai.com' ? [plain] : [plain, qualified]
}

// Classify without echoing upstream text, which may include credentials or user input.
async function notFoundKind(response: http.IncomingMessage) {
  const body = await readJSON(response, 65536).catch(() => null)
  const detail = body?.error ?? body
  const description = typeof detail === 'string' ? detail : `${detail?.code} ${detail?.message} ${detail?.param}`
  if (/model|deployment/i.test(description)) return 'model'
  if (/route|endpoint|path|unknown url/i.test(description)) return 'route'
  return 'unknown'
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && URL.parse(origin)?.host !== request.headers.get('host'))
    return error(403, 'Use the same origin as the Voxelume server.')
  if (!request.body || request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return error(415, 'Expected JSON.')

  const endpoint = process.env.VOXELUME_API_ENDPOINT?.trim()
  const key = process.env.VOXELUME_API_KEY?.trim()
  if (!endpoint || !key || /[\r\n]/.test(key))
    return error(503, 'Configure VOXELUME_API_ENDPOINT and VOXELUME_API_KEY on the server.')
  let url: URL
  try {
    url = new URL(completionURL(endpoint))
  } catch {
    return error(503, 'Invalid VOXELUME_API_ENDPOINT on the server.')
  }

  let hasVideo = false
  let messages: unknown[]
  try {
    const input = await readJSON(request.body, 24 * 1024 * 1024)
    if (!Array.isArray(input?.messages) || !input.messages.length || Object.keys(input).length !== 1)
      return error(400, 'Expected only a non-empty messages array.')
    for (const message of input.messages) {
      if (!Array.isArray(message?.content)) continue
      for (const part of message.content) {
        if (part?.type !== 'video_url') continue
        const data = part.video_url?.url
        if (typeof data !== 'string' || data.length > 4 * Math.ceil(16 * 1024 * 1024 / 3) + 23 ||
          !/^data:video\/(mp4|webm);base64,[A-Za-z0-9+/]+=*$/.test(data))
          return error(400, 'Expected an inline MP4 or WebM video up to 16 MiB.')
        hasVideo = true
      }
    }
    const last = input.messages.at(-1)
    const content = last?.content
    const hasInput = typeof content === 'string' ? content.trim() : Array.isArray(content) && content.some(
      part => (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) ||
        (part?.type === 'image_url' && typeof part.image_url?.url === 'string' && part.image_url.url.trim()) ||
        part?.type === 'video_url',
    )
    if (last?.role !== 'user' || !hasInput) return error(400, 'Provide text, an image or a video.')
    messages = input.messages
  } catch (e) {
    return e instanceof TooLarge ? error(413, hints[413]) : error(400, 'Invalid JSON request.')
  }

  const planning = request.headers.get('X-Voxelume-Phase') === 'outline'
  const timeout = AbortSignal.timeout(providerTimeout)
  const idle = new AbortController()
  const signal = AbortSignal.any([request.signal, timeout, idle.signal])
  const timeoutMessage = () => idle.signal.aborted
    ? `Provider connection inactive for ${providerIdleTimeout / 60_000} minutes. Check provider status and retry.`
    : `Generation reached the ${providerTimeout / 60_000}-minute limit. Build the main structure first, then refine it.`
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
    const streaming = request.headers.get('accept') === 'application/x-ndjson'
    const send = (model: string, stream = streaming) => new Promise<http.IncomingMessage>((resolve, reject) => {
      const req = transport.request(url, {
        method: 'POST', agent: false, signal, family: address.family,
        lookup: (_, __, done) => done(null, address.address, address.family),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
      }, resolve)
      // Socket activity (including reasoning) renews this timer, not the overall deadline.
      req.setTimeout(providerIdleTimeout, () => idle.abort())
      req.on('error', reject)
      req.end(JSON.stringify({
        model, reasoning_effort: planning ? 'low' : 'high', messages, stream,
      }))
    })
    const [primary, alternate] = modelIDs(url.hostname)
    const attempted = [primary]
    let upstream = await send(primary)
    if (upstream.statusCode === 404) {
      let kind = await notFoundKind(upstream)
      if (alternate && kind !== 'route' && !signal.aborted) {
        attempted.push(alternate)
        upstream = await send(alternate)
        if (upstream.statusCode === 404) kind = await notFoundKind(upstream)
      }
      if (upstream.statusCode === 404) {
        const hint = kind === 'model'
          ? 'Model not found or unavailable to this key. Check the provider’s model ID and access.'
          : kind === 'route'
            ? 'Chat Completions route not found. Check the base URL and API version.'
            : 'Check the Chat Completions base URL and model access.'
        return error(404, `Provider 404 (${attempted.join(', ')}). ${hint}`)
      }
    }
    // Retry only an explicit rejection of streaming, never an interrupted completion.
    if (streaming && [400, 422].includes(upstream.statusCode ?? 0)) {
      const rejection = await readJSON(upstream, 65536).catch(() => null)
      const detail = rejection?.error ?? rejection
      if (detail?.param === 'stream' || /\bstream(?:ing)?\b/i.test(detail?.message ?? ''))
        upstream = await send(attempted.at(-1)!, false)
    }
    const status = upstream.statusCode ?? 502
    if (status !== 200) {
      upstream.destroy()
      if (hasVideo && [400, 415, 422].includes(status))
        return error(status, `Provider ${status}. Check direct video support for Astra or retry without video.`)
      if (status >= 300 && status < 400) return error(502, 'Provider redirected. Enter the final API endpoint.')
      return error(status >= 400 && status <= 599 ? status : 502, `Provider ${status}. ${hints[status] ?? 'Retry or check the provider.'}`)
    }
    if (upstream.headers['content-type']?.includes('text/event-stream')) {
      const encoder = new TextEncoder()
      let cancelled = false
      const body = new ReadableStream({
        async start(controller) {
          const emit = (event: object) => {
            if (!cancelled) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'))
          }
          // Keep downstream proxies active without reporting fictitious plan progress.
          const heartbeat = setInterval(() => emit({ keepalive: true }), 15_000)
          try {
            emit({ connected: true })
            const content = await readPlan(upstream, progress => emit({ progress }),
              planning ? undefined : (size, ops) => emit({ size, ops }), planning)
            emit({ content })
          } catch (e) {
            if (cancelled || request.signal.aborted) return
            const message = timeout.aborted || idle.signal.aborted ? timeoutMessage()
              : e instanceof PlanStreamError ? e.message
              : e instanceof SyntaxError ? 'Invalid provider stream JSON. Check Chat Completions compatibility.'
              : 'Provider connection interrupted. Retry or check the server network.'
            console.warn('Generation stream failed:', message)
            emit({ error: message })
          } finally {
            clearInterval(heartbeat)
            if (!cancelled) controller.close()
          }
        },
        cancel() {
          cancelled = true
          upstream.destroy()
        },
      })
      return new Response(body, { headers: {
        ...headers, 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no',
        'Content-Encoding': 'identity',
      } })
    }
    const choice = (await readJSON(upstream, 4 * 1024 * 1024))?.choices?.[0]
    checkFinish(choice?.finish_reason)
    const content = choice?.message?.content
    if (typeof content !== 'string') return error(502, 'Expected a Chat Completions response.')
    return Response.json({ content }, { headers })
  } catch (e) {
    if (timeout.aborted || idle.signal.aborted) return error(504, timeoutMessage())
    if (e instanceof PlanStreamError) return error(502, e.message)
    if (e instanceof TooLarge) return error(502, 'Provider response too large. Try a smaller build.')
    if (e instanceof SyntaxError) return error(502, 'Provider returned invalid JSON. Check the Chat Completions endpoint.')
    return error(502, 'Voxelume could not reach the provider. Check the endpoint and server network.')
  }
}
