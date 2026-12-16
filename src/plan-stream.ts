export const providerTimeout = 30 * 60_000
export const providerIdleTimeout = 10 * 60_000

export interface Activity {
  characters: number
  dimensions?: string
  operations?: number
  material?: string
}

// Only summarize complete fields of the draft. The final plan still goes through compile().
export function activity(content: string): Activity {
  const size = content.match(/"size"\s*:\s*\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\]/)
  const ops = content.matchAll(/\[\s*"(?:fill|shell)"\s*,\s*"([a-z0-9_]+)(?:\[[^"]*\])?"(?:\s*,\s*\d+){6}\s*\]/g)
  let operations = 0, material
  for (const op of ops) {
    operations++
    material = op[1].replaceAll('_', ' ')
  }
  return { characters: content.length, dimensions: size?.slice(1).join(' × '), operations, material }
}

// Only fixed, locally authored messages may cross the provider boundary.
export class PlanStreamError extends Error {}

export function checkFinish(reason: unknown) {
  if (reason == null || reason === 'stop') return
  if (reason === 'length') throw new PlanStreamError('Provider output limit reached. Request a smaller build.')
  if (reason === 'content_filter') throw new PlanStreamError('Provider filtered the build. Revise the request.')
  throw new PlanStreamError('Provider stopped without a plan. Check model compatibility.')
}

// A network chunk can end inside a UTF-8 character or an event line.
export async function* lines(source: AsyncIterable<Uint8Array>, limit: number) {
  let pending = '', bytes = 0
  const decoder = new TextDecoder()
  for await (const chunk of source) {
    bytes += chunk.byteLength
    if (bytes > limit) throw new PlanStreamError('Response too large. Try a smaller build.')
    const parts = (pending + decoder.decode(chunk, { stream: true })).split('\n')
    pending = parts.pop()!
    yield* parts
  }
  pending += decoder.decode()
  if (pending) yield pending
}

export async function readPlan(source: AsyncIterable<Uint8Array>, update: (info: Activity) => void) {
  // Token-by-token SSE repeats metadata and may include substantial reasoning.
  // Bound transport independently without raising the plan's 4 MiB budget.
  const encoder = new TextEncoder()
  let content = '', bytes = 0, finished = false, last = -Infinity
  for await (const line of lines(source, 32 * 1024 * 1024)) {
    if (!line.startsWith('data:')) continue
    const data = line.slice(5).trim()
    if (!data) continue
    if (data === '[DONE]') {
      finished = true
      break
    }
    const event = JSON.parse(data)
    if (event.error) throw new PlanStreamError('Provider interrupted the build. Retry or check provider status.')
    const choice = event.choices?.[0]
    checkFinish(choice?.finish_reason)
    const text = choice?.delta?.content
    if (text != null && typeof text !== 'string')
      throw new PlanStreamError('Invalid provider content. Check Chat Completions compatibility.')
    if (text) {
      bytes += encoder.encode(text).byteLength
      if (bytes > 4 * 1024 * 1024) throw new PlanStreamError('Plan too large. Try a smaller build.')
      content += text
      if (performance.now() - last >= 250) {
        update(activity(content))
        last = performance.now()
      }
    }
    if (choice?.finish_reason === 'stop') {
      finished = true
      break
    }
  }
  if (!finished) throw new PlanStreamError('Provider stream ended before completion. Retry the build.')
  if (!content.trim()) throw new PlanStreamError('Provider returned no plan. Check model compatibility.')
  return content
}
