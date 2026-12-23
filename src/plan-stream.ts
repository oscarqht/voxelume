import { viewerCells } from './capacity.ts'
export const outlineLimit = 16000
export const providerTimeout = 30 * 60_000
export const providerIdleTimeout = 10 * 60_000

export interface Activity {
  keepalive?: boolean
  checkedPages?: number
  stage?: string
  detail?: string
  characters: number
  dimensions?: string
  operations?: number
  material?: string
  text?: string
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
  const summary = /"summary"\s*:\s*("(?:\\.|[^"\\]){0,500}")/.exec(content)?.[1]
  let text: string | undefined
  if (summary) try { text = JSON.parse(summary).slice(0, 300) } catch { /* Incomplete summary. */ }
  return { characters: content.length, ...(text ? { text } : {}), dimensions: size?.slice(1).join(' × '), operations, material }
}

// Only fixed, locally authored messages may cross the provider boundary.
export class PlanStreamError extends Error {}

export function checkFinish(reason: unknown) {
  if (reason == null || reason === 'stop') return
  if (reason === 'length') throw new PlanStreamError('Provider output limit reached.')
  if (reason === 'content_filter') throw new PlanStreamError('Provider filtered the build. Revise the request.')
  throw new PlanStreamError('Provider stopped without a plan. Check model compatibility.')
}

// A network chunk can end inside a UTF-8 character or an event line.
export async function* lines(source: AsyncIterable<Uint8Array>, limit: number) {
  let pending = '', bytes = 0
  const decoder = new TextDecoder()
  for await (const chunk of source) {
    bytes += chunk.byteLength
    if (bytes > limit) throw new PlanStreamError('Response too large.')
    const parts = (pending + decoder.decode(chunk, { stream: true })).split('\n')
    pending = parts.pop()!
    yield* parts
  }
  pending += decoder.decode()
  if (pending) yield pending
}

// Scan only new characters. Parse complete array values, never a guessed
// closing quote or coordinate. The worker checks the accumulated plan with compile.
export function draftReader(emit: (size: number[], ops: unknown[][]) => void) {
  let depth = 0, quoted = false, escaped = false, stopped = false
  let key = '', token = '', item = '', readingOps = false
  let size: number[] | undefined
  let pending: unknown[][] = []
  return (text: string) => {
    if (stopped) return
    try {
      for (const c of text) {
        if (readingOps && depth === 2 && !/[\s,\[\]]/.test(c)) throw Error()
        if (item) item += c
        if (quoted) {
          if (escaped) escaped = false
          else if (c === '\\') escaped = true
          else if (c === '"') {
            quoted = false
          }
          if (quoted && depth === 1 && token.length < 16) token += c
          continue
        }
        if (c === '"') {
          quoted = true
          token = ''
        } else if (depth === 1 && c === ':') key = token
        else if (c === '[' || c === '{') {
          if (depth === 1) {
            readingOps = key === 'ops' && c === '['
            if (key === 'size' && c === '[') item = '['
          } else if (depth === 2 && readingOps && c === '[') item = '['
          depth++
        } else if (c === ']' || c === '}') {
          depth--
          if (item && depth === (readingOps ? 2 : 1)) {
            const value = JSON.parse(item)
            item = ''
            if (!Array.isArray(value)) throw Error()
            if (readingOps) {
              if (value.length !== 8 || !['fill', 'shell'].includes(value[0]) ||
                typeof value[1] !== 'string' || value[1].length > 160 || !value.slice(2).every(Number.isInteger)) throw Error()
              pending.push(value)
            } else {
              if (size || value.length !== 3 || !value.every(n => Number.isInteger(n) && n >= 1 && n <= 65535) ||
                value[0] * value[1] * value[2] > viewerCells) throw Error()
              size = value
            }
          }
          if (depth === 1) readingOps = false
          if (!depth) { stopped = true; break }
        }
      }
    } catch { stopped = true }
    if (size && pending.length) {
      emit(size, pending)
      pending = []
    }
  }
}

export async function readPlan(source: AsyncIterable<Uint8Array>, update: (info: Activity) => void,
  draft?: (size: number[], ops: unknown[][]) => void,
  planning = false,
) {
  const scan = draft && draftReader(draft)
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
      if (bytes > 4 * 1024 * 1024) throw new PlanStreamError('Plan too large.')
      content += text
      if (planning && content.length > outlineLimit) throw new PlanStreamError('Section outline too large.')
      scan?.(text)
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
