import type { Plan } from './generation.ts'
import { outlineLimit, type Activity } from './plan-stream.ts'
import { capacity } from './capacity.ts'

type Outline = { size: number[]; design: string; sections: string[] }
type Page = Plan & { section: number; page: number; more: boolean; summary: string }
export type Checkpoint = { outline?: Outline; pages: Page[] }
const manifest = `Plan a Minecraft Java schematic. Instead of operations return ONLY compact JSON: {"size":[width,height,depth],"design":"shared palette, anchors, elevations, connections and requirements","sections":["feature and global bounds", ...]}. Cover every requested feature in 2–32 distinct, ordered, manageable sections. Use one global origin. Never reduce requested scope. Aim for 3–6 sections, starting with a visible foundation or silhouette. Use strings only for design (under 600 characters) and each section (under 160). Target under 2000 characters total; hard limit ${outlineLimit}. No ops, markdown or explanation.`
const interrupted = /output limit|too large|interrupted|before completion|incomplete JSON/i

export function context({preserved, pairedDoors, ...plan}: Plan) {
  if (plan.ops.length <= 1000 && JSON.stringify(plan).length < 48000) return plan
  const materials = new Set<string>()
  for (const op of plan.ops) if (materials.size < 100) materials.add(op[1])
  return {
    size: plan.size,
    requirements: plan.requirements,
    materials: [...materials],
    total: plan.ops.length,
    anchors: plan.ops.slice(0, 64),
    recent: plan.ops.slice(-128),
    note: 'Partial context only. All prior operations remain in place. Preserve unaffected areas.',
  }
}

// Keep the foundation and the newest work in replay order, without copying
// the entire checkpoint on each streamed operation.
export function previewOps(accepted: Plan['ops'], incoming: Plan['ops'] = []) {
  const limit = 8192, anchors = 1024
  if (accepted.length + incoming.length <= limit) return accepted.concat(incoming)
  const head = accepted.slice(0, anchors)
  if (head.length < anchors) head.push(...incoming.slice(0, anchors - head.length))
  const tail = limit - anchors
  return head.concat(incoming.length < tail ? accepted.slice(incoming.length - tail) : [], incoming.slice(-tail))
}

export async function stages(
  text: string,
  previous: Plan | undefined,
  state: Checkpoint,
  signal: AbortSignal,
  request: (instruction: string, label?: string, stream?: (partial: Plan) => void) => Promise<Plan>,
  update: (info: Activity) => void,
  supported: (block: string) => boolean,
  draft?: (plan: Plan, reset?: boolean) => void,
  checked?: () => void,
): Promise<Plan> {
  const normalized = text.replace(/(\d),(?=\d{3}(?:\b|[xX]))/g, '$1')
  const span = Number(normalized.match(/\b(\d{3,})[ -]*blocks?\b/i)?.[1] ?? 0)
  const dimensions = normalized
    .match(/\b(\d+)\s*[x×]\s*(\d+)\s*[x×]\s*(\d+)\b/i)
    ?.slice(1)
    .map(Number)
  const complex =
    span >= 256 ||
    /\b(huge|massive|megacity|metropolis|multi-stage|entire city)\b/i.test(text) ||
    dimensions?.some(n => n >= 256) ||
    /\b\d{3,}\s*[x×]\s*\d+/i.test(normalized)
  const resuming = !!state.outline
  if (!state.outline) {
    let result: unknown
    if (!complex) {
      try {
        const single = await request(
          'For complex builds that cannot fit one response, use this alternative: ' + manifest,
        )
        if (!single || typeof single !== 'object') throw Error('Invalid structure plan.')
        if (('more' in single && single.more) || 'section' in single) throw Error('Incomplete JSON plan.')
        if (!('sections' in single)) return single
        result = single
      } catch (e) {
        signal.throwIfAborted()
        if (!(e instanceof Error && interrupted.test(e.message))) throw e
      }
    }
    signal.throwIfAborted()
    const constraints = [
      dimensions && `Exact size: ${JSON.stringify(dimensions)}.`,
      previous && `Do not shrink ${JSON.stringify(previous.size)} or change protected cells.`,
      span && `Cover at least ${span} blocks on one axis.`,
    ].filter(Boolean).join(' ')
    let issue = ''
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted()
      const correction = issue ? ` Correct the previous outline: ${issue} Keep it under 2000 characters.` : ''
      const label = 'Planning sections'
      update({ characters: 0, stage: label, detail: issue ? `Replanning: ${issue}` : 'Defining dimensions and shared design…' })
      try {
        const raw = (result ?? await request(`${manifest} ${constraints}${correction}`, label)) as Outline
        signal.throwIfAborted()
        if (!Array.isArray(raw?.size) || raw.size.length !== 3 || !raw.size.every(Number.isInteger))
          throw Error('Invalid outline size: provide [width,height,depth] as three integers.')
        capacity(raw.size, previous?.ops.length ?? 0)
        if (dimensions?.some((n, i) => raw.size[i] !== n) ||
            raw.size.some((v, i) => v < (previous?.size[i] ?? 1)) || Math.max(...raw.size) < span)
          issue = 'Dimensions do not match the requested or existing build.'
        else if (JSON.stringify(raw).length > outlineLimit)
          issue = `Section outline exceeds ${outlineLimit} characters.`
        else if (typeof raw.design !== 'string' || !raw.design.trim())
          issue = 'Shared design must be a nonempty string.'
        else if (!Array.isArray(raw.sections) || raw.sections.length < 2 || raw.sections.length > 32 ||
          raw.sections.some((s) => typeof s !== 'string' || !s.trim()) ||
          new Set(raw.sections.map((s) => s.trim().toLowerCase())).size !== raw.sections.length)
          issue = 'Provide 2–32 distinct nonempty section strings.'
        else {
          state.outline = { size: raw.size, design: raw.design, sections: raw.sections }
          checked?.()
          break
        }
      } catch (e) {
        signal.throwIfAborted()
        if (!(e instanceof Error && /invalid outline size|section outline too large|output limit|incomplete JSON/i.test(e.message))) throw e
        issue = e.message
      }
      if (attempt) throw Error(`${issue} Retry planning.`)
      result = undefined
    }
  }
  const { size, sections, design } = state.outline
  const pages = state.pages
  const plan: Plan = {
    size,
    ops: [],
    requirements: [previous?.requirements, text, design, ...sections].filter(Boolean).join('\n'),
  }
  function append(part: Page) {
    if (part.elevatorOrigin !== undefined) plan.elevatorOrigin = part.elevatorOrigin
    for (const op of part.ops) plan.ops.push(op)
    if (part.moves) plan.moves = (plan.moves ?? []).concat(part.moves)
    if (part.entities) plan.entities = (plan.entities ?? []).concat(part.entities)
    if (part.inventories) plan.inventories = (plan.inventories ?? []).concat(part.inventories)
    if (part.creatures) plan.creatures = part.creatures
  }
  pages.forEach(append)
  if (resuming) draft?.(plan, true)
  let retained = pages.reduce((sum, p) => sum + JSON.stringify(p).length, 0)
  let requests = 0
  while (true) {
    signal.throwIfAborted()
    const last = pages.at(-1)
    const section = last ? last.section + Number(!last.more) : 1
    if (section > sections.length) return plan
    const page = last?.more ? last.page + 1 : 1
    const label = `Section ${section} of ${sections.length} · page ${page}`
    let correction = ''
    for (let attempt = 0; ; attempt++) {
      if (++requests > 80) throw Error('Automatic request budget reached. Retry to resume.')
      const title = attempt ? `Retrying ${label}` : label
      update({ characters: 0, stage: title, checkedPages: pages.length, detail: correction || sections[section - 1] })
      const instruction = `Design: ${JSON.stringify(state.outline)}. Generate ONLY section ${section}, page ${page}: ${sections[section - 1]}.
Return one JSON object with these top-level fields: {"section":${section},"page":${page},"size":[${size}],"more":false,"summary":"work done","ops":[["fill","stone",0,0,0,0,0,0]]}. Replace the example ops with actual work. Use global coordinates from [0,0,0] through [${size.map(n => n - 1)}] inclusive.
At most ${attempt ? 60 : 180} ops; set more:true if unfinished, false only when complete. No repeats. Include any complete creature list only once. Prior page notes: ${JSON.stringify(pages.slice(-8).map((p) => p.summary.slice(0, 250)))}. Recent joins: ${JSON.stringify(plan.ops.slice(-16))}
${correction && `The previous page was rejected: ${correction} Return the entire corrected page, not a delta. Preserve all requested features.`}`
      let streamed = false
      const stream = (partial: Plan) => {
        if (signal.aborted || partial.size?.length !== 3 || size.some((n, i) => n !== partial.size[i])) return
        streamed = true
        draft?.({ size, ops: previewOps(plan.ops, partial.ops) })
      }
      try {
        const response = await request(instruction, title, draft ? stream : undefined)
        signal.throwIfAborted()
        const part = checkedPage(response, section, page, size, supported)
        if (part.creatures && plan.creatures?.length) {
          if (part.creatures.length) throw Error('Invalid section response: omit the already supplied creature list.')
          delete part.creatures
        }
        // A large empty bounding box must not substitute for a requested span.
        if (!previous && span && section === sections.length && !part.more) {
          const low = [...size],
            high = [-1, -1, -1]
          for (const ops of [plan.ops, part.ops])
            for (const op of ops) {
              if (/^(minecraft:)?air$/.test(op[1])) continue
              for (let i = 0; i < 3; i++) {
                low[i] = Math.min(low[i], Number(op[i + 2]))
                high[i] = Math.max(high[i], Number(op[i + 5]))
              }
            }
          if (high.every((v, i) => v - low[i] + 1 < span))
            throw Error('Incomplete section response: requested span not covered.')
        }
        const encoded = JSON.stringify(part.ops)
        if (pages.some((p) => p.ops.length === part.ops.length && JSON.stringify(p.ops) === encoded))
          throw Error('Duplicate section response.')
        const { bytes } = capacity(size, (previous?.ops.length ?? 0) + plan.ops.length + part.ops.length)
        retained += JSON.stringify(part).length
        if (retained * 16 > bytes) throw Error('Checkpoint working memory exhausted.')
        pages.push(part)
        checked?.()
        append(part)
        break
      } catch (e) {
        signal.throwIfAborted()
        if (streamed) draft?.(plan, true)
        if (
          attempt ||
          !(
            e instanceof Error &&
            (interrupted.test(e.message) || /section response|connection|reach the Voxelume/i.test(e.message))
          )
        )
          throw e
        correction = /section response/i.test(e.message) ? e.message : 'The response was interrupted. Use a shorter page with more:true if needed.'
      }
    }
    draft?.(plan)
  }
}

// The active request determines page identity and dimensions. Never guess completion,
// accept a conflicting identity, or drop an operation to make a page pass.
function checkedPage(response: unknown, section: number, page: number, size: number[],
  supported: (block: string) => boolean): Page {
  const invalid = (reason: string) => Error(`Invalid section response (section ${section}, page ${page}): ${reason}`)
  if (!response || typeof response !== 'object' || Array.isArray(response) || 'sections' in response)
    throw invalid('Return one page of operations, not an outline.')
  const raw = response as Page
  const matches = (value: unknown, expected: number) => value === expected || value === String(expected)
  if ((raw.section !== undefined && !matches(raw.section, section)) ||
      (raw.page !== undefined && !matches(raw.page, page)))
    throw invalid(`Expected section ${section}, page ${page}.`)
  if (raw.size !== undefined && (!Array.isArray(raw.size) || raw.size.length !== 3 ||
      size.some((n, i) => !matches(raw.size[i], n))))
    throw invalid(`Use global size [${size}], not local dimensions.`)
  const flag: unknown = raw.more
  const more = flag === 'true' ? true : flag === 'false' ? false : flag
  if (typeof more !== 'boolean') throw invalid('Specify more:true if unfinished or more:false if complete.')
  for (const key of ['creatures', 'entities', 'inventories', 'moves'] as const) {
    const records = raw[key]
    if (records === undefined) continue
    if (!Array.isArray(records)) throw invalid(`${key} must be an array.`)
    const index = records.findIndex(item => !item || typeof item !== 'object' || Array.isArray(item))
    if (index !== -1) throw invalid(`${key}[${index}] must be an object.`)
  }
  if (!Array.isArray(raw.ops) || !raw.ops.length) throw invalid('Include a nonempty ops array.')
  const ops = raw.ops.map((op, index): Plan['ops'][number] => {
    const label = `Operation ${index + 1}`
    if (!Array.isArray(op) || op.length !== 8 || !['fill', 'shell'].includes(op[0]))
      throw invalid(`${label} must be [fill or shell,block,x1,y1,z1,x2,y2,z2].`)
    const [kind, block, x, y, z, X, Y, Z] = op
    if (typeof block !== 'string' || block.length > 160 || !supported(block)) {
      const name = typeof block === 'string' && /^[a-z0-9_:[\],=-]{1,160}$/i.test(block) ? ` (${block})` : ''
      throw invalid(`${label} uses an unsupported block or state${name}. Use a valid Java block ID and properties.`)
    }
    for (let i = 0; i < 3; i++) {
      for (const value of [op[i + 2], op[i + 5]]) {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= size[i])
          throw invalid(`${label} needs integer ${'XYZ'[i]} coordinates from 0 to ${size[i] - 1}.`)
      }
    }
    return [kind, block, Math.min(x, X), Math.min(y, Y), Math.min(z, Z), Math.max(x, X), Math.max(y, Y), Math.max(z, Z)]
  })
  const summary = typeof raw.summary === 'string' && raw.summary.trim() || `Section ${section}, page ${page}`
  return { ...raw, section, page, size, more, summary, ops }
}
