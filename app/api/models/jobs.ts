import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as pause } from 'node:timers/promises'
import { repairCircuit, repairLimit } from '../../../src/circuit-repair.ts'
import { contract } from '../../../src/circuit-check.ts'
import { prompt, blockState, validOperation, compileGenerated, consumePlan, generate, type Plan, type PlanRequest, type Turn } from '../../../src/generation.ts'
import { importedPlan, providerContext } from '../../../src/generation-input.ts'
import { preset } from '../../../src/interview.ts'
import { capacity } from '../../../src/capacity.ts'
import { type Activity } from '../../../src/plan-stream.ts'
import { jobActive, type JobSnapshot, type JobStatus, type ModelJob } from '../../../src/model-job.ts'
import { previewOps, type Checkpoint } from '../../../src/sections.ts'
import { generateResponse } from '../generate/provider.ts'
import type { ResolvedProvider } from '../generate/settings.ts'
import { json, transaction } from './storage.ts'
import { minecraft } from './minecraft.ts'
import { modelThumbnail } from './job-thumbnail.ts'

export interface BuildInput { text: string; references: string[] }
interface Row {
  id: string; rev: number; parent: string | null; status: JobStatus; seq: number; started: number;
  input: string | null; activity: string | null; preview: string | null; preview_seq: number;
  checkpoint: string | null; candidate: string | null; choices: string | null;
  replacement: string | null; selected: string | null; message: string | null;
}
interface Model { rev: number; active: string | null }
const leaseMs = 15_000
const activeSQL = "('running','replacement','cancelling')"
const maxJobs = 2
const workers = new Map<string, AbortController>()
const missing = () => json({ error: 'Model not found.' }, 404)
const conflict = (error = 'The Model changed. Reopen it before editing.') => json({ error }, 409)
const parse = <T>(raw: string | null | undefined, fallback: T): T => raw ? JSON.parse(raw) : fallback
function expire(db: DatabaseSync) {
  // A missing heartbeat is never permission to replay a provider call.
  db.prepare(`UPDATE model_jobs SET status=CASE WHEN status='cancelling' THEN 'cancelled' ELSE 'interrupted' END,
    message=CASE WHEN status='cancelling' THEN 'Cancelled. The saved Model is unchanged.'
      ELSE 'Interrupted by a server restart or lost worker. Retry when ready.' END,
    replacement=NULL,selected=NULL,seq=seq+1 WHERE status IN ${activeSQL} AND lease<=?`).run(Date.now())
}
const findModel = (db: DatabaseSync, id: string) => db.prepare('SELECT rev,active FROM models WHERE id=?').get(id) as unknown as Model | undefined
const findJob = (db: DatabaseSync, id: string) => db.prepare('SELECT * FROM model_jobs WHERE model=?').get(id) as unknown as Row | undefined
export function snapshot(id: string, cursor?: { id: string; previewSeq: number }) {
  return transaction(db => {
    expire(db)
    const model = findModel(db, id)
    if (!model) return missing()
    const row = db.prepare(`SELECT id,rev,parent,status,seq,started,activity,preview_seq,replacement,message,
      text FROM model_jobs WHERE model=?`).get(id)
    const job = row ? {
      id: row.id, seq: row.seq, status: row.status, started: row.started, rev: row.rev, parent: row.parent,
      text: row.text ?? '', activity: parse(String(row.activity ?? ''), null), previewSeq: row.preview_seq,
      replacement: parse(String(row.replacement ?? ''), null), message: row.message,
    } as ModelJob : null
    if (job && job.status !== 'completed' && (cursor?.id !== job.id || cursor.previewSeq !== job.previewSeq)) {
      const preview = db.prepare('SELECT preview FROM model_jobs WHERE model=?').get(id)?.preview as string | null
      job.preview = parse(preview, null)
    }
    return json({ job, active: model.active, rev: model.rev } satisfies JobSnapshot)
  })
}

export function startJob(id: string, rev: number, provider: ResolvedProvider, input?: BuildInput, retry?: string) {
  let work: Row | undefined
  const response = transaction(db => {
    expire(db)
    const model = findModel(db, id)
    if (!model) return missing()
    const old = findJob(db, id)
    if (model.rev !== rev) return conflict()
    if (old && jobActive(old.status)) return retry ? conflict() : json({ id: old.id, attached: true }, 202)
    if (!retry && old && old.status !== 'completed') return conflict('Retry or discard the current draft first.')
    if (retry && (!old || old.rev !== rev || old.parent !== model.active || old.id !== retry || !old.input || old.status === 'completed')) return conflict('This job is no longer available to retry.')
    if (Number(db.prepare(`SELECT count(*) AS n FROM model_jobs WHERE status IN ${activeSQL}`).get()?.n) >= maxJobs)
      return json({ error: 'The server has two active builds. Retry after one finishes.' }, 429)
    const now = Date.now(), job = crypto.randomUUID()
    const activity = JSON.stringify({ characters: 0, stage: 'Preparing build' })
    if (retry) {
      // Rotate the worker identity, not the draft. Late writes from the old run cannot match.
      db.prepare(`UPDATE model_jobs SET id=?,status='running',started=?,lease=?,activity=?,message=NULL,
        replacement=NULL,selected=NULL,seq=seq+1 WHERE model=? AND id=?`).run(job, now, now + leaseMs, activity, id, retry)
    } else {
      db.prepare('DELETE FROM model_jobs WHERE model=?').run(id)
      db.prepare(`INSERT INTO model_jobs(model,id,rev,parent,status,started,lease,input,text,activity)
        VALUES(?,?,?,?,'running',?,?,?,?,?)`).run(id, job, rev, model.active, now, now + leaseMs,
        JSON.stringify(input), input!.text, activity)
    }
    work = findJob(db, id)
    return json({ id: job }, 202)
  })
  if (response.ok && work) {
    const job = work, controller = new AbortController()
    workers.set(job.id, controller)
    // This task owns its own abort signal. No incoming Request is retained.
    setImmediate(() => void runJob(id, job, controller, provider))
  }
  return response
}

export function discardJob(id: string, job: string, rev: number) {
  return transaction(db => {
    expire(db)
    const row = findJob(db, id)
    if (findModel(db, id)?.rev !== rev || !row || row.id !== job || jobActive(row.status) || row.status === 'completed')
      return conflict('Check the current draft before discarding.')
    db.prepare('DELETE FROM model_jobs WHERE model=? AND id=?').run(id, job)
    return json({ ok: true })
  })
}

export function jobAction(id: string, job: string, action: 'cancel' | 'replace', token?: string, block?: string) {
  const response = transaction(db => {
    expire(db)
    const row = findJob(db, id)
    if (!row || row.id !== job) return conflict('This job is no longer current.')
    if (action === 'cancel') {
      if (jobActive(row.status)) db.prepare(`UPDATE model_jobs SET status='cancelling', replacement=NULL,
        selected=NULL,seq=seq+1 WHERE id=? AND status<>'cancelling'`).run(job)
    } else {
      const choice = parse<ModelJob['replacement']>(row.replacement, null)
      if (row.status !== 'replacement' || !choice || choice.token !== token || !block || !choice.choices.includes(block))
        return conflict('This block replacement is no longer available.')
      const choices = new Map(parse<[string, string][]>(row.choices, []))
      choices.set(choice.block, block)
      db.prepare(`UPDATE model_jobs SET status='running',replacement=NULL,selected=?,choices=?,seq=seq+1 WHERE id=?`)
        .run(block, JSON.stringify([...choices]), job)
    }
    return json({ ok: true })
  })
  if (response.ok && action === 'cancel') workers.get(job)?.abort()
  return response
}

const planRequester = (provider: ResolvedProvider): PlanRequest => async (messages, signal, update, draft, planning) => {
  signal.throwIfAborted()
  const response = await generateResponse(new Request('http://voxelume.internal/', {
    method: 'POST', signal, body: JSON.stringify({ messages }),
    headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson',
      ...(planning ? { 'X-Voxelume-Phase': 'outline' } : {}) },
  }), provider)
  return consumePlan(response, update, draft, signal)
}

async function runJob(model: string, job: Row, controller: AbortController, provider: ResolvedProvider) {
  const requestPlan = planRequester(provider)
  const deadline = AbortSignal.timeout(90 * 60_000)
  const signal = AbortSignal.any([controller.signal, deadline])
  const owned = (work: (db: DatabaseSync) => void) => {
    signal.throwIfAborted()
    let cancelled = false
    const result = transaction(db => {
      const row = db.prepare('SELECT status,lease FROM model_jobs WHERE id=?').get(job.id)
      if (!row || row.status === 'cancelling' || Number(row.lease) <= Date.now() || !jobActive(row.status as JobStatus)) {
        cancelled = true
        return conflict()
      }
      work(db)
      db.prepare('UPDATE model_jobs SET lease=? WHERE id=?').run(Date.now() + leaseMs, job.id)
      return json(null)
    })
    if (cancelled) controller.abort()
    signal.throwIfAborted()
    if (!result.ok) throw Error('Could not update job storage. Check disk space and retry.')
  }
  let lastWrite = 0, dirty = false, current: Activity = { characters: 0 }, lastText = '', pending: (() => ModelJob['preview']) | undefined
  const flush = (force = false) => {
    if (!force && Date.now() - lastWrite < 350) return
    const preview = JSON.stringify(pending?.()) ?? null
    owned(db => {
      db.prepare(`UPDATE model_jobs SET activity=?,preview=COALESCE(?,preview),
        preview_seq=preview_seq+?,seq=seq+1 WHERE id=?`).run(JSON.stringify(current), preview, Number(!!preview), job.id)
    })
    pending = undefined
    dirty = false
    lastWrite = Date.now()
  }
  const heartbeat = setInterval(() => {
    try { if (dirty || pending) flush(true); else owned(() => {}) } catch (error) { controller.abort(error) }
  }, 1000)
  try {
    const input = parse<BuildInput>(job.input, { text: '', references: [] })
    const state = parse<Checkpoint>(job.checkpoint, { pages: [] })
    let base: Plan | undefined, imported: Uint8Array | undefined, turns: Turn[] = [], stale = false
    owned(db => {
      if (findModel(db, model)?.rev !== job.rev) { stale = true; return }
      if (job.parent) {
        const version = db.prepare('SELECT plan FROM versions WHERE id=?').get(job.parent)
        base = parse(version?.plan as string | null, undefined)
        if (!base) imported = db.prepare('SELECT file FROM versions WHERE id=?').get(job.parent)?.file as Uint8Array
      }
      turns = db.prepare(`SELECT body FROM turns WHERE model=? ORDER BY rowid DESC LIMIT 10`).all(model)
        .reverse().map(row => JSON.parse(String(row.body)))
    })
    if (stale) throw Error('The Model changed before generation could start. Reopen it to retry.')
    if (imported) base = await importedPlan(new File([new Uint8Array(imported)], 'Imported.schem'))
    const update = (info: Activity) => {
      signal.throwIfAborted()
      if (info.keepalive) return
      if (info.text) lastText = info.text
      const stage = info.stage || (info.characters ? (base ? 'Drafting changes' : 'Drafting structure') : 'Provider connected')
      const important = !!info.detail || stage !== current.stage
      current = { ...info, stage, text: lastText, detail: info.detail ?? (stage === current.stage ? current.detail : undefined),
        checkedPages: info.checkedPages ?? current.checkedPages }
      dirty = true
      flush(important)
    }
    const previewFor = (plan: Plan): ModelJob['preview'] => {
      try {
        const ops = previewOps(plan.ops).filter(op => validOperation(op, plan.size) &&
          (blockState(op[1]) || /^floating_(water|lava)$/.test(op[1])))
        if (!ops.length || (!base && !ops.some(op => op[1] !== 'air'))) return
        const { cells, bytes } = capacity(plan.size, ops.length + (base?.ops.length ?? 0))
        if (cells * 48 + ops.length * 1024 < bytes) return { plan: { size: plan.size, ops } }
        if (!base && state.outline) {
          const scale = 4, size = plan.size.map(n => Math.ceil(n / scale))
          if (size.reduce((a,b) => a*b, 1) * 48 + ops.length * 1024 < bytes) return { originalSize: plan.size,
            plan: { size, ops: ops.map(([kind, block, ...xyz]) => [kind, block, ...xyz.map(n => Math.floor(n / scale))] as Plan['ops'][number]) } }
        }
      } catch { /* An invalid draft cannot prevent final validation. */ }
    }
    const draft = (plan: Plan, reset = false) => {
      signal.throwIfAborted()
      if (!Array.isArray(plan?.ops) || !Array.isArray(plan.size)) return
      // Validate only the latest snapshot per flush. JSON null explicitly clears
      // a rejected first page, while SQL NULL leaves the previous frame alone.
      pending = () => previewFor(plan) ?? (reset ? null : undefined)
      // Progress events are throttled separately from streamed geometry. Keep
      // single-plan counts in sync even when the next chunk has no progress event.
      if (!reset && !state.outline && current.stage?.startsWith('Drafting ')) {
        const block = plan.ops.at(-1)?.[1]
        if (typeof block === 'string') current = { ...current, operations: plan.ops.length,
          material: block.split('[', 1)[0].slice(0, 160).replaceAll('_', ' ') }
      }
      flush(reset)
    }
    const checked = () => {
      const data = JSON.stringify(state)
      if (data.length > 8 * 1024 * 1024) return
      owned(db => { db.prepare('UPDATE model_jobs SET checkpoint=? WHERE id=?').run(data, job.id) })
    }
    const choices = new Map(parse<[string, string][]>(job.choices, []))
    let repairs = 0
    const remember = (block: string, choice: string) => {
      choices.set(block, choice)
      owned(db => { db.prepare('UPDATE model_jobs SET choices=?,selected=NULL WHERE id=?').run(JSON.stringify([...choices]), job.id) })
      return choice
    }
    const replace = async (block: string, options: readonly string[]) => {
      const saved = choices.get(block)
      if (saved && options.includes(saved)) return saved
      if (repairs < 3) {
        repairs++
        const stage = `Replacing unsupported block (${repairs}/3)`
        update({ characters: 0, stage, detail: block })
        const allowed = options.filter(name => name !== 'air')
        const response = await requestPlan([
          { role: 'system', content: 'Choose a replacement for the unsupported Minecraft block from the provided list. Return only JSON {"block":"exact_name"}.' },
          { role: 'user', content: [{ type: 'text', text: JSON.stringify({ block, allowed }) }] },
        ], signal, info => update({ ...info, stage })).catch(() => null)
        signal.throwIfAborted()
        const choice = (response as { block?: unknown } | null)?.block
        if (response && typeof choice === 'string' && allowed.includes(choice) && Object.keys(response).length === 1)
          return remember(block, choice)
      }
      const replacement = JSON.stringify({ token: crypto.randomUUID(), block, choices: [...options].sort() })
      owned(db => { db.prepare(`UPDATE model_jobs SET status='replacement',replacement=?,selected=NULL,seq=seq+1 WHERE id=?`).run(replacement, job.id) })
      for (;;) {
        await pause(250, undefined, { signal })
        let choice: string | undefined
        owned(db => { choice = db.prepare('SELECT selected FROM model_jobs WHERE id=?').get(job.id)?.selected as string | undefined })
        if (choice && options.includes(choice)) return remember(block, choice)
      }
    }
    const storeCandidate = (plan: Plan) => {
      const data = JSON.stringify(plan)
      if (data.length <= 8 * 1024 * 1024) owned(db => { db.prepare('UPDATE model_jobs SET candidate=? WHERE id=?').run(data, job.id) })
    }
    let candidate = parse<Plan | undefined>(job.candidate, undefined)
    if (!candidate) {
      candidate = (!base && !input.references.length ? preset(input.text) : undefined) ?? await generate(
        providerContext(turns, input.references), input.text, input.references, signal, base, update, draft, state, requestPlan, checked, replace)
      // A malformed response with no geometry must not trap Retry in a validation loop.
      if (Array.isArray(candidate?.size) && Array.isArray(candidate.ops) && candidate.ops.length) storeCandidate(candidate)
    }
    draft(candidate)
    const summary = (candidate as Plan & {summary?: unknown})?.summary
    update({ characters: 0, stage: 'Building schematic', detail: 'Checking dimensions and placing blocks…', text: typeof summary === 'string' ? summary.slice(0, 300) : undefined })
    // Keep the contract outside the provider response, including across resumed edits.
    const intent = [base?.circuitIntent, input.text].filter(Boolean).join('\n')
    const rules = contract(intent)
    let fixes = 0
    const result = await repairCircuit(candidate, base, signal, async (plan, requirePiston) => {
      if (rules.required || fixes) {
        update({ characters: 0, stage: `Local circuit test · ${fixes}/${repairLimit} repairs`,
          detail: rules.sorter && rules.vault ? 'Testing passage, separate levers and two mixed batches…' : rules.sorter ? 'Checking mixed batches, filters, overflow and stock counts…' : rules.vault ? 'Testing all nine blocks, three Walk lanes and two resets…' : rules.elevator ? `Testing ${rules.elevator} floors, Walk rides, door locks and return…` : rules.passage ? 'Checking trigger, collision, passage and reset…' : 'Checking inputs, timing, outputs and reset…' })
        await pause(0, undefined, { signal })
      }
      const compiled = await compileGenerated(plan, base, replace, signal, update, requestPlan, intent, requirePiston)
      if (compiled.report || rules.required) {
        signal.throwIfAborted()
        update({ characters: 0, stage: `Minecraft circuit test · ${fixes}/${repairLimit} repairs`,
          detail: `Preview passed · ${compiled.report}. Replaying the exported schematic on Java 26.1 (up to 90 s)…` })
        const verified = await minecraft.verify(compiled.file, rules, signal)
        compiled.report = `${verified} · ${compiled.report}`
      }
      return compiled
    }, async (instruction, stage, reason) => {
      fixes++
      update({ characters: 0, stage, detail: reason })
      const context = JSON.stringify({ request: intent, checks: rules, current: base && { size: base.size, ops: base.ops, inventories: rules.sorter ? base.inventories : undefined } })
      if (context.length + instruction.length > 2 ** 20) throw Error(`Circuit repair context too large. ${reason}`)
      const corrected = await requestPlan([
        { role: 'system', content: prompt },
        { role: 'user', content: [{ type: 'text', text: `${context}\n${instruction}` }] },
      ], signal, info => update({ ...info, stage }), draft)
      signal.throwIfAborted()
      if (!Array.isArray(corrected?.ops) || !Array.isArray(corrected.size)) throw Error(`Invalid repair response. ${reason}`)
      candidate = corrected
      storeCandidate(corrected)
      draft(corrected, true)
      return corrected
    })
    const passed = result.report ? `Circuit passed · ${result.report} · ${fixes} repair${fixes === 1 ? '' : 's'}` : ''
    // Store the validated delta, including support fixes, before thumbnail or save can fail.
    const validated = { ...candidate, ops: result.plan.ops.slice(base?.ops.length ?? 0) }
    draft(validated)
    storeCandidate(validated)
    if (base?.requirements && result.plan.requirements === base.requirements)
      result.plan.requirements = [base.requirements, input.text].filter(Boolean).join('\n').slice(-4000)
    update({ characters: 0, stage: 'Saving to shared library', detail: passed || 'Preparing the saved version and thumbnail…' })
    const file = new Uint8Array(await result.file.arrayBuffer())
    const image = await modelThumbnail(result.file)
    owned(db => {
      const m = findModel(db, model)
      if (m?.rev !== job.rev || m.active !== job.parent) {
        db.prepare(`UPDATE model_jobs SET status='failed',message=?,seq=seq+1 WHERE id=?`).run(
          'The Model changed during generation. The saved version was not overwritten. Discard the outdated draft to start a new request.', job.id)
        return
      }
      const now = Date.now()
      db.prepare('INSERT INTO versions VALUES(?,?,?,?,?,?,?,?,NULL)').run(job.id, model, now, job.parent,
        JSON.stringify(result.plan.size), JSON.stringify(result.plan), image, file)
      db.prepare('INSERT INTO turns VALUES(?,?)').run(model, JSON.stringify({ ...input, reply: result.reply }))
      db.prepare('UPDATE models SET active=?,updated=?,rev=rev+1 WHERE id=?').run(job.id, now, model)
      db.prepare(`UPDATE model_jobs SET status='completed',message=?,seq=seq+1,input=NULL,text='',preview=NULL,
        candidate=NULL,checkpoint=NULL,choices=NULL WHERE id=?`).run(passed || 'Saved to shared library.', job.id)
    })
  } catch (error) {
    transaction(db => {
      const preview = pending?.()
      if (preview) db.prepare(`UPDATE model_jobs SET preview=?,preview_seq=preview_seq+1 WHERE id=? AND status IN ${activeSQL}`).run(JSON.stringify(preview), job.id)
      db.prepare(`UPDATE model_jobs SET status=CASE WHEN status='cancelling' THEN 'cancelled' ELSE 'failed' END,
        message=CASE WHEN status='cancelling' THEN 'Cancelled. The saved Model is unchanged.' ELSE ? END,
        replacement=NULL,selected=NULL,seq=seq+1 WHERE id=? AND status IN ${activeSQL}`).run(
        deadline.aborted ? 'Build time limit reached. Retry or divide the build into smaller requests.' :
          error instanceof Error ? error.message.slice(0, 500) : 'Generation failed. Retry the build.', job.id)
      return json(null)
    })
  } finally {
    clearInterval(heartbeat)
    workers.delete(job.id)
  }
}
