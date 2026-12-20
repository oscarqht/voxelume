import type { Plan } from './generation.ts'
import { outlineLimit, type Activity } from './plan-stream.ts'
import { capacity } from './capacity.ts'

type Outline = { size: number[]; design: string; sections: string[] }
type Page = Plan & { section: number; page: number; more: boolean; summary: string }
export type Checkpoint = { outline?: Outline; pages: Page[] }
const manifest = `Plan a Minecraft Java schematic. Instead of operations return ONLY compact JSON: {"size":[width,height,depth],"design":"shared palette, anchors, elevations, connections and requirements","sections":["feature and global bounds", ...]}. Cover every requested feature in 2–32 distinct, ordered, manageable sections. Use one global origin. Never reduce requested scope. Aim for 3–6 sections, starting with a visible foundation or silhouette. Use strings only for design (under 600 characters) and each section (under 160). Target under 2000 characters total; hard limit ${outlineLimit}. No ops, markdown or explanation.`
const interrupted = /output limit|too large|interrupted|before completion|incomplete JSON/i

export function context({preserved, ...plan}: Plan) {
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

export async function stages(
  text: string,
  previous: Plan | undefined,
  state: Checkpoint,
  signal: AbortSignal,
  request: (instruction: string, label?: string) => Promise<Plan>,
  update: (info: Activity) => void,
  supported: (block: string) => boolean,
  draft?: (plan: Plan) => void,
): Promise<Plan> {
  const span = Number(text.replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\b(\d{3,})[ -]*blocks?\b/i)?.[1] ?? 0)
  const dimensions = text
    .match(/\b(\d+)\s*[x×]\s*(\d+)\s*[x×]\s*(\d+)\b/i)
    ?.slice(1)
    .map(Number)
  const complex =
    span >= 256 ||
    /\b(huge|massive|megacity|metropolis|multi-stage|entire city)\b/i.test(text) ||
    /\b\d{3,}\s*[x×]\s*\d+/i.test(text)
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
        capacity(raw?.size, previous?.ops.length ?? 0)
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
          break
        }
      } catch (e) {
        signal.throwIfAborted()
        if (!(e instanceof Error && /section outline too large|output limit|incomplete JSON/i.test(e.message))) throw e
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
    for (const op of part.ops) plan.ops.push(op)
    if (part.moves) plan.moves = (plan.moves ?? []).concat(part.moves)
    if (part.entities) plan.entities = (plan.entities ?? []).concat(part.entities)
    if (part.inventories) plan.inventories = (plan.inventories ?? []).concat(part.inventories)
    if (part.creatures) plan.creatures = part.creatures
  }
  pages.forEach(append)
  let retained = pages.reduce((sum, p) => sum + JSON.stringify(p).length, 0)
  let requests = 0
  while (true) {
    signal.throwIfAborted()
    const last = pages.at(-1)
    const section = last ? last.section + Number(!last.more) : 1
    if (section > sections.length) return plan
    const page = last?.more ? last.page + 1 : 1
    const label = `Section ${section} of ${sections.length} · page ${page}`
    for (let attempt = 0; ; attempt++) {
      if (++requests > 80) throw Error('Automatic request budget reached. Retry to resume.')
      const title = attempt ? `Retrying ${label}` : label
      update({ characters: 0, stage: title, detail: sections[section - 1] })
      const instruction = `Design: ${JSON.stringify(state.outline)}. Generate ONLY section ${section}, page ${page}. Return the normal plan plus numeric section:${section}, page:${page}, boolean more and a summary. Use exact global size and coordinates. At most ${attempt ? 60 : 180} ops; set more:true if unfinished, false only when complete. No repeats. Include any complete creature list only once. Prior page notes: ${JSON.stringify(pages.slice(-8).map((p) => p.summary.slice(0, 250)))}. Recent joins: ${JSON.stringify(plan.ops.slice(-16))}`
      try {
        const part = (await request(instruction, title)) as Page
        signal.throwIfAborted()
        if (
          !part ||
          part.section !== section ||
          part.page !== page ||
          typeof part.more !== 'boolean' ||
          typeof part.summary !== 'string' ||
          !part.summary.trim() ||
          JSON.stringify(part.size) !== JSON.stringify(size) ||
          !Array.isArray(part.ops) ||
          !part.ops.length ||
          [part.creatures, part.entities, part.inventories, part.moves].some(
            (a) => a !== undefined && !Array.isArray(a),
          ) ||
          (part.creatures && plan.creatures) ||
          part.ops.some(
            (op) =>
              !Array.isArray(op) ||
              op.length !== 8 ||
              !['fill', 'shell'].includes(op[0]) ||
              typeof op[1] !== 'string' ||
              op[1].length > 160 ||
              !supported(op[1]) ||
              size.some((v, i) => {
                const lo = Number(op[i + 2]),
                  hi = Number(op[i + 5])
                return (
                  !Number.isInteger(op[i + 2]) || !Number.isInteger(op[i + 5]) || lo < 0 || hi < lo || hi >= v
                )
              }),
          )
        )
          throw Error('Invalid section response.')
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
        append(part)
        break
      } catch (e) {
        signal.throwIfAborted()
        if (
          attempt ||
          !(
            e instanceof Error &&
            (interrupted.test(e.message) || /section response|connection|reach the Voxelume/i.test(e.message))
          )
        )
          throw e
      }
    }
    draft?.(plan)
  }
}
