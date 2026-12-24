import { resolveProvider } from '../../generate/settings.ts'
import { setTimeout as pause } from 'node:timers/promises'
import { discardJob, jobAction, snapshot, startJob, type BuildInput } from '../jobs.ts'
import { json, valid } from '../storage.ts'
import { jobActive, type JobSnapshot } from '../../../../src/model-job.ts'

export const runtime = 'nodejs'
const maxBody = 23 * 1024 * 1024
const bad = () => json({ error: 'Invalid generation request.' }, 400)

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams
  const id = query.get('id')
  if (!valid(id)) return bad()
  if (query.get('stream') !== '1') return snapshot(id)
  let closed = false, previous = '', sent = 0
  const controller = new AbortController()
  const signal = AbortSignal.any([request.signal, controller.signal])
  const encoder = new TextEncoder(), expires = Date.now() + 60_000
  let cursor: { id: string; previewSeq: number } | undefined
  return new Response(new ReadableStream({
    async pull(stream) {
      while (!closed && !signal.aborted) {
        if (Date.now() >= expires) { stream.close(); return }
        const response = snapshot(id, cursor)
        const value = await response.json()
        if (closed || signal.aborted) break
        if (!response.ok) {
          stream.enqueue(encoder.encode(JSON.stringify({ error: value.error }) + '\n'))
          stream.close()
          return
        }
        const { job, rev }: JobSnapshot = value
        const key = `${job?.id}:${job?.seq}:${rev}`
        if (key !== previous) {
          previous = key
          sent = Date.now()
          if (job) cursor = { id: job.id, previewSeq: job.previewSeq }
          stream.enqueue(encoder.encode(JSON.stringify(value) + '\n'))
          if (!job || !jobActive(job.status)) stream.close()
          return
        }
        if (Date.now() - sent >= 10_000) {
          sent = Date.now()
          stream.enqueue(encoder.encode('{"keepalive":true}\n'))
          return
        }
        await pause(400, undefined, { signal }).catch(() => undefined)
      }
      if (!closed) stream.close()
    },
    cancel() { closed = true; controller.abort() },
  }), { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no', 'Content-Encoding': 'identity' } })
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && URL.parse(origin)?.host !== request.headers.get('host'))
    return json({ error: 'Use the same origin as the Voxelume server.' }, 403)
  if (!request.body || request.headers.get('content-type')?.split(';')[0] !== 'application/json') return bad()
  if (Number(request.headers.get('content-length')) > maxBody) return json({ error: 'Request too large.' }, 413)
  let body
  try {
    const chunks: Uint8Array[] = []
    let size = 0
    for await (const chunk of request.body) {
      size += chunk.byteLength
      if (size > maxBody) return json({ error: 'Request too large.' }, 413)
      chunks.push(chunk)
    }
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch { return bad() }
  if (!valid(body?.id)) return bad()
  const { action, id, job, rev, consent } = body
  if (action === 'cancel' && valid(job)) return jobAction(id, job, action)
  if (action === 'replace' && valid(job) && valid(body.token) && typeof body.block === 'string' && body.block.length <= 160)
    return jobAction(id, job, action, body.token, body.block)
  if (!Number.isSafeInteger(rev)) return bad()
  if (action === 'discard' && valid(job)) return discardJob(id, job, rev)
  if (action === 'retry' && valid(job)) {
    const provider = await resolveProvider(body.provider)
    if ('error' in provider) return json({ error: provider.error }, provider.status)
    return startJob(id, rev, consent === true, provider, undefined, job)
  }
  if (action !== 'start') return bad()
  const { text, references }: BuildInput = body
  if (typeof text !== 'string' || text.length > 4000 || !Array.isArray(references) || references.length > 10 ||
      (!text.trim() && !references.length) || references.some(ref => typeof ref !== 'string' ||
        !/^data:(image\/(png|jpeg|webp)|video\/(mp4|webm));base64,[A-Za-z0-9+/]+=*$/.test(ref) ||
        (ref.startsWith('data:video/') && ref.length > 4 * Math.ceil(16 * 1024 * 1024 / 3) + 23)) ||
      references.reduce((n, ref) => n + ref.length, 0) > 22 * 1024 * 1024) return bad()
  const provider = await resolveProvider(body.provider)
  if ('error' in provider) return json({ error: provider.error }, provider.status)
  return startJob(id, rev, consent === true, provider, { text: text.trim(), references })
}
