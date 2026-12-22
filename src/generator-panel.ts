import { capture, identical } from './preservation.ts'
import { buildDraft, type BuildDraft } from './build-drafts.ts'
import { capacity } from './capacity.ts'
import { decode } from './schematic.ts'
import { preset } from './interview.ts'
import { bindSave } from './save-schematic.ts'
import { providerIdleTimeout, providerTimeout, type Activity } from './plan-stream.ts'
import { bindLibrary, key, store, type Model } from './library.ts'
import { blockState, generate, compile, compileGenerated, recoverDraft, type Plan, type Turn } from './generation.ts'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

// Keep a self-contained download for browsers without a native save dialog.
function dataURL(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

async function readImage(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw Error('Choose PNG, JPEG or WebP images up to 8 MiB each.')
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.88)
}

async function readReference(file: File) {
  if (!file.type.startsWith('video/')) return readImage(file)
  if (!['video/mp4', 'video/webm'].includes(file.type) || file.size > 16 * 1024 * 1024)
    throw Error('Choose an MP4 or WebM video up to 16 MiB.')
  const video = document.createElement('video')
  const source = URL.createObjectURL(file)
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(Error('Cannot play this video. Choose a compatible MP4 or WebM.'))
      const timer = setTimeout(fail, 10000)
      video.onerror = () => { clearTimeout(timer); fail() }
      video.onloadeddata = () => {
        clearTimeout(timer)
        if (video.videoWidth && video.videoHeight) resolve()
        else fail()
      }
      video.muted = true
      video.preload = 'auto'
      video.src = source
    })
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(source)
  }
  return dataURL(file)
}

function mediaPreview(url: string) {
  const media = url.startsWith('data:video/') ? document.createElement('video') : new Image()
  if (media instanceof HTMLVideoElement) {
    media.controls = true
    media.muted = true
    media.playsInline = true
  }
  media.src = url
  return media
}

export function bindGenerator(
  onChatChange: (show: boolean) => void,
  status: (text: string, temporary: boolean) => void,
  livePreview: (previous: Plan | undefined, signal: AbortSignal) => {
    clear: () => void
    update: (plan: Plan | File, originalSize?: number[]) => void; stop: () => void; restore: () => void; commit: () => void
  },
  currentThumbnail: () => string,
  thumbnail: (file?: File) => Promise<string>,
  preview: (file: File, signal: AbortSignal, keepRotation?: boolean) => Promise<void>,
) {
  const toggle = el('ai-toggle'),
    panel = el('ai'),
    chat = el('ai-panel')
  const feedback = el('feedback'),
    send = el<HTMLButtonElement>('send'),
    sharePlan = el<HTMLInputElement>('share-plan'),
    cancel = el('cancel'),
    picker = el<HTMLInputElement>('references'),
    prompt = el<HTMLTextAreaElement>('prompt'),
    link = el<HTMLAnchorElement>('schem'),
    download = el<HTMLButtonElement>('download-schem'),
    history = el('history')
  const turns: Turn[] = []
  let references: string[] = [],
    plan: Plan | undefined,
    active: AbortController | undefined
  function open(on: boolean) {
    if (!on && !pending?.partial) hideDraft()
    panel.hidden = !on
    toggle.ariaExpanded = String(on)
    onChatChange(on)
    chat.scrollTop = 0
  }
  toggle.onclick = () => open(Boolean(panel.hidden))
  el('ai-close').onclick = () => open(false)
  // Discard credentials saved by earlier versions without reading them.
  try {
    localStorage.removeItem('voxelume.provider')
  } catch {
    // Storage may be disabled; generation no longer needs it.
  }
  function attachments() {
    el('attachments').replaceChildren(
      ...references.map((url, i) => {
        const button = document.createElement('button')
        const media = mediaPreview(url)
        button.ariaLabel = `Remove reference ${i + 1}`
        if (media instanceof HTMLImageElement) button.append(media)
        button.append('×')
        button.onclick = () => {
          references.splice(i, 1)
          attachments()
        }
        if (media instanceof HTMLImageElement) return button
        const group = document.createElement('span')
        group.append(media, button)
        return group
      }),
    )
  }
  function updateSharing() {
    const needsConsent = model?.imported && !sharePlan.checked
    send.disabled = el<HTMLButtonElement>('draft-continue').disabled = library.disabled || !!needsConsent
  }
  sharePlan.onchange = updateSharing
  function lock(value: boolean) {
    library.disabled = value
    updateCoverButton()
    for (const control of panel.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLButtonElement | HTMLTextAreaElement
    >('input,select,button,textarea'))
      if (control !== cancel && control.id !== 'ai-close') control.disabled = value
    updateSharing()
  }
  el('attach').onclick = () => picker.click()
  picker.onchange = () => {
    const files = [...picker.files!]
    picker.value = ''
    void addReferences(files)
  }
  prompt.onpaste = async event => {
    const data = event.clipboardData
    if (!data || prompt.disabled) return
    // Files and items usually describe the same images. Read only one list.
    const files = data.files.length
      ? [...data.files]
      : [...data.items].flatMap(item => item.getAsFile() ?? [])
    const images = files.filter(file => file.type.startsWith('image/'))
    if (!images.length) return
    event.preventDefault()
    await addReferences(images)
    // Locking the controls during decoding can blur the textarea.
    if (document.activeElement === document.body) prompt.focus()
  }
  async function addReferences(files: File[]) {
    feedback.textContent = ''
    if (references.length + files.length > 10) {
      feedback.textContent = 'Limit: 10 references per request.'
      return
    }
    lock(true)
    try {
      // Keep room for the plan and instructions within the 24 MiB JSON limit.
      let size = references.reduce((n, url) => n + url.length, 0)
      for (const file of files) {
        feedback.textContent = `Preparing ${file.name}…`
        const url = await readReference(file)
        size += url.length
        if (size > 22 * 1024 * 1024) throw Error('Request too large. Use smaller files.')
        references.push(url)
      }
      feedback.textContent = ''
    } catch (e) {
      feedback.textContent =
        e instanceof Error && e.constructor === Error
          ? e.message
          : 'Cannot read attachment. Choose another file.'
    } finally {
      attachments()
      lock(false)
    }
  }
  function setDownload(file?: File, url = '') {
    link.onclick = null
    el('schem-status').hidden = true
    link.removeAttribute('href')
    download.hidden = !file
    download.onclick = null
    if (!file) return
    link.href = url
    link.download = file.name
    bindSave(link, file, text => {
      const message = el('schem-status')
      message.hidden = !text || panel.hidden
      if (panel.hidden) status(text, true)
      else message.textContent = text
    })
    download.onclick = () => link.click()
  }
  const recovery = el('recovery')
  const viewDraft = el<HTMLButtonElement>('draft-view')
  const draftLink = el<HTMLAnchorElement>('draft-download')
  let pending: BuildDraft | undefined
  let draftId = ''
  const normalLabel = send.textContent
  async function showDraft(draft: BuildDraft, local: boolean) {
    const snapshot = draft.ready ?? draft.partial
    recovery.hidden = false
    recovery.querySelector('p')!.textContent = (draft.ready ? 'Build ready' : snapshot || draft.state.outline || draft.candidate ? 'Unfinished draft' : 'Request draft') +
      (local ? ' · Saved in this browser' : ' · Could not save locally. Keep this tab open.')
    viewDraft.hidden = !snapshot
    draftLink.hidden = true
    draftLink.removeAttribute('href')
    if (snapshot) {
      const url = await dataURL(snapshot.file).catch(() => '')
      if (url) {
        draftLink.href = url
        draftLink.download = snapshot.file.name
        draftLink.hidden = false
      }
    }
    send.textContent = 'Retry'
    el('draft-continue').textContent = draft.ready ? 'Retry save' : 'Continue from draft'
  }
  let draftView: ReturnType<typeof livePreview> | undefined
  function hideDraft() {
    draftView?.restore()
    draftView = undefined
    updateCoverButton()
    viewDraft.textContent = 'Preview draft'
  }
  function clearDraft() {
    hideDraft()
    pending = undefined
    send.textContent = plan ? 'Refine structure' : normalLabel
    recovery.hidden = true
    draftLink.removeAttribute('href')
  }
  viewDraft.onclick = () => {
    if (draftView) return hideDraft()
    const savedDraft = pending?.ready ?? pending?.partial
    if (!savedDraft) return
    draftView = livePreview(plan, new AbortController().signal)
    updateCoverButton()
    draftView.update(savedDraft.file)
    viewDraft.textContent = 'Close preview'
  }
  const note = el('save-note')
  const library = el<HTMLButtonElement>('saved-builds')
  let model: Model | undefined, blocked = ''
  const cover = el<HTMLButtonElement>('set-thumbnail')
  let savingCover = false
  function updateCoverButton() {
    cover.hidden = !model?.active || model.version !== model.active
    cover.disabled = savingCover || library.disabled || !!draftView
  }
  cover.onclick = async () => {
    if (!model?.active || cover.hidden || cover.disabled || active) return
    savingCover = true
    updateCoverButton()
    status('Saving thumbnail…', false)
    try {
      await store({ action: 'cover', id: model.id, rev: model.rev, version: model.active, image: currentThumbnail() })
      status('Thumbnail saved', true)
    } catch (error) {
      status(`Could not save thumbnail. ${error instanceof Error ? error.message : 'Try again.'}`, true)
    } finally {
      savingCover = false
      updateCoverButton()
    }
  }
  let importModel: ((file: File) => void) | undefined
  if (!toggle.hidden && location.protocol !== 'file:') importModel = bindLibrary(library, thumbnail, async (row, file) => {
    active = new AbortController()
    lock(true)
    try {
      if (file) {
        await preview(file, active.signal)
        setDownload(file, await dataURL(file))
        el('result').hidden = false
        prompt.placeholder = 'What should change?'
        send.textContent = 'Refine structure'
        blocked = ''
        plan = row.plan ?? undefined
        if (!plan && row.imported) {
          try { plan = await importedPlan(file) }
          catch { blocked = 'View only: unsupported blocks, extra data or plan limits. Original preserved.' }
        }
        if (row.version !== row.active) blocked = 'Preview only. Restore or duplicate this version to edit.'
      }
      for (const turn of row.turns) {
        turns.push(turn)
        const user = document.createElement('p'), answer = document.createElement('p')
        user.textContent = turn.text || 'Use these references'
        for (const url of turn.references) user.append(mediaPreview(url))
        answer.textContent = turn.reply
        history.append(user, answer)
      }
      model = row
      sharePlan.checked = false
      el('import-sharing').hidden = !row.imported || !!blocked
      clearDraft()
      draftId = `${row.id}:${row.active ?? 'new'}`
      feedback.textContent = blocked
      if (!blocked) {
        pending = await buildDraft(draftId).catch(() => {
          feedback.textContent = 'Local draft storage unavailable.'
          return undefined
        })
        if (pending) {
          prompt.value = pending.text
          references = pending.refs.slice()
          attachments()
          feedback.textContent = pending.error ?? ''
          await showDraft(pending, true)
        }
      }
      open(true)
      history.scrollTop = history.scrollHeight
    } finally { active = undefined; lock(false) }
  })
  async function saveVersion(plan: Plan, turn?: Turn) {
    if (!model || blocked) throw Error(blocked || 'Open a Model first.')
    const version = key()
    const result = await store({action:'save',id:model.id,rev:model.rev,parent:model.active,version,plan,turn,image:await thumbnail()})
    model.rev = result.rev
    model.active = model.version = version
  }
  const abort = () => active?.abort()
  cancel.onclick = abort
  send.onclick = () => run()
  el('draft-discard').onclick = async () => {
    lock(true)
    try {
      await buildDraft(draftId, null)
      clearDraft()
      feedback.textContent = 'Draft discarded.'
    } catch {
      clearDraft()
      feedback.textContent = 'Draft cleared from this tab. Could not verify removal from browser storage.'
    }
    finally { lock(false) }
  }
  el('draft-continue').onclick = () => {
    if (!pending) return
    prompt.value = pending.text
    references = pending.refs.slice()
    attachments()
    void run()
  }
  async function run() {
    if (!model || blocked || active) { feedback.textContent = blocked || 'Open a Model first.'; return }
    const text = prompt.value.trim()
    const same = pending && pending.text === text && pending.refs.length === references.length &&
      pending.refs.every((r, i) => references[i] === r)
    const retry = same ? pending : undefined
    const last = retry?.state.pages.at(-1)
    const staged = retry?.state.outline && (!last || last.more || last.section < retry.state.outline.sections.length)
    const resume = staged ? undefined : retry?.partial
    const base = resume?.plan ?? retry?.base ?? plan
    if (!references.length && !text) {
      feedback.textContent = plan
        ? 'Describe a change or attach a reference.'
        : 'Describe a structure or attach an image or video.'
      return
    }
    if (model.imported && !sharePlan.checked) return
    sharePlan.checked = false
    active = new AbortController()
    const { signal } = active
    note.textContent = ''
    lock(true)
    cancel.hidden = false
    send.hidden = true
    feedback.textContent = ''
    const card = el('build-progress'), stage = el('build-stage'), detail = el('build-detail')
    const wait = el('build-wait'), elapsed = el('elapsed')
    const start = performance.now()
    let lastUpdate = start
    let lastSignal: number | undefined
    let pageStatus = ''
    let context = ''
    let waiting = true
    const limits = `Provider limits: ${providerTimeout / 60_000} min total, ${providerIdleTimeout / 60_000} min idle.`
    const tick = () => {
      const now = performance.now()
      const seconds = Math.floor((now - start) / 1000)
      elapsed.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
      if (!waiting) return
      const quiet = Math.floor((now - lastUpdate) / 1000)
      const age = lastSignal === undefined ? undefined : Math.floor((now - lastSignal) / 1000)
      const connection = age === undefined ? 'Waiting for the server to respond.'
        : age >= 45 ? `No server signal for ${age}s. Check your connection.`
        : `Last server signal ${age}s ago. Waiting for AI output.`
      wait.textContent = [pageStatus, quiet >= 15 ? `${connection} No new output for ${quiet}s. ${limits}` : '']
        .filter(Boolean).join(' ')
    }
    const update = (info: Activity) => {
      if (signal.aborted) return
      const now = performance.now()
      // A heartbeat confirms the server connection, not progress on the plan.
      if (info.keepalive) { lastSignal = now; tick(); return }
      if (info.detail) {
        lastSignal = undefined
        lastUpdate = now
        context = info.detail
        pageStatus = info.checkedPages === undefined ? ''
          : `${info.checkedPages} ${info.checkedPages === 1 ? 'page' : 'pages'} checked. Only checked pages appear in the preview.`
      } else {
        lastSignal = now
        if (info.characters) lastUpdate = now
      }
      tick()
      const label = info.stage ?? (!info.characters ? 'Provider connected' : plan ? 'Drafting changes' : 'Drafting structure')
      if (stage.textContent !== label) stage.textContent = label
      if (info.detail) { detail.textContent = info.detail; return }
      // A transport handshake is not new section progress. Keep the feature or repair reason visible.
      if (info.stage && !info.characters) return
      detail.textContent = !info.characters ? 'Waiting for the first part of the plan…' : [
        info.stage && context,
        info.dimensions && `${info.dimensions} blocks`,
        info.operations ? `${info.operations} build operation${info.operations === 1 ? '' : 's'}`
          : '',
        `${info.characters.toLocaleString()} characters received`,
        info.material && `Latest: ${info.material}`,
      ].filter(Boolean).join(' · ')
    }
    stage.textContent = plan ? 'Requesting changes' : 'Requesting a build plan'
    detail.textContent = 'Waiting for the AI provider. This can take a few minutes.'
    card.hidden = false
    tick()
    const timer = window.setInterval(tick, 1000)
    chat.scrollTop = chat.scrollHeight
    hideDraft()
    const live = livePreview(base, signal)
    if (!base) live.clear()
    let streamed: Plan | undefined
    const candidates: Plan[] = []
    try {
      if (!retry || resume && !retry.ready)
        pending = { text, base, refs: references.slice(), state: { pages: [] }, partial: resume, error: retry?.error }
      else pending = retry
      // A malformed plan may be impossible to render. Give the provider bounded
      // repair context without treating unvalidated operations as committed work.
      const raw = !staged && !resume ? retry?.candidate : undefined
      const request = resume
        ? `Continue this unfinished plan. Preserve existing work; supply only corrective and missing operations. Last error: ${retry?.error ?? ''}\n${text}`
        : raw && Array.isArray(raw.ops)
          ? `Repair the unfinished response. Return the full corrected change, preserving valid work. Last error: ${retry?.error}\nDraft excerpt: ${JSON.stringify({ size: raw.size, ops: raw.ops.slice(0, 128) }).slice(0, 12000)}\n${text}`
          : text
      let next = pending.ready
      if (!next) {
        const response = (!base && !references.length ? preset(request) : undefined) ?? await generate(providerContext(turns, references), request, references, signal, base, update, partial => {
          streamed = partial
          const {cells,bytes} = capacity(partial.size,partial.ops.length + (base?.ops.length ?? 0))
          // Concurrent preview and final assembly need separate grids and geometry.
          if (cells * 48 + partial.ops.length * 1024 < bytes) live.update(partial)
          else if (!base && pending?.state.pages.length) {
            // Only downsample validated pages, never imported work or the plan used for saving.
            const scale = 4
            const size = partial.size.map(n => Math.ceil(n / scale))
            if (size[0] * size[1] * size[2] * 48 + cells * 12 + partial.ops.length * 1024 + 16 * 1024 ** 2 < bytes) {
              live.update({ size, ops: partial.ops.map(([kind, block, x, y, z, X, Y, Z]) => [kind, block,
                Math.floor(x / scale), Math.floor(y / scale), Math.floor(z / scale),
                Math.floor(X / scale), Math.floor(Y / scale), Math.floor(Z / scale)]) }, partial.size)
            }
          }
        }, pending.state)
        candidates.push(response)
        live.stop()
        signal.throwIfAborted()
        waiting = false
        wait.textContent = ''
        stage.textContent = 'Building schematic'
        detail.textContent = 'Checking dimensions and placing blocks…'
        await new Promise(resolve => setTimeout(resolve, 0))
        signal.throwIfAborted()
        next = await compileGenerated(response, base, async (block, choices) => {
          signal.throwIfAborted()
          stage.textContent = 'Choose a replacement'
          detail.textContent = `Unsupported block: ${block}. Replace all uses in this build without regenerating.`
          const select = document.createElement('select')
          select.ariaLabel = 'Replacement block'
          select.add(new Option('Choose a block…', ''))
          for (const name of [...choices].sort()) select.add(new Option(name, name))
          const apply = document.createElement('button')
          apply.type = 'button'
          apply.textContent = 'Replace and continue'
          apply.disabled = true
          select.onchange = () => { apply.disabled = !select.value }
          wait.replaceChildren(select, apply)
          chat.scrollTop = chat.scrollHeight
          select.focus()
          return new Promise<string>((resolve, reject) => {
            const stop = () => reject(signal.reason)
            signal.addEventListener('abort', stop, { once: true })
            apply.onclick = () => {
              signal.removeEventListener('abort', stop)
              resolve(select.value)
            }
          }).finally(() => wait.replaceChildren())
        }, signal, update)
        if (base?.requirements && next.plan.requirements === base.requirements) next.plan.requirements = [base?.requirements, resume ? '' : text].filter(Boolean).join('\n').slice(-4000)
        pending.ready = next
      } else live.stop()
      signal.throwIfAborted()
      // Prepare a self-contained download before the click. WebKit can leave blob:
      // downloads pending after receiving every byte. Keep the schematic local.
      const url = await dataURL(next.file)
      signal.throwIfAborted()
      stage.textContent = 'Rendering 3D preview'
      detail.textContent = `${next.plan.size.join(' × ')} blocks · ${next.plan.ops.length} operations`
      await preview(next.file, signal, true)
      signal.throwIfAborted()
      cancel.hidden = true
      stage.textContent = 'Saving to shared library…'
      await saveVersion(next.plan, { text, references, reply: next.reply })
      live.commit()
      await buildDraft(draftId, null).catch(() => undefined)
      draftId = `${model.id}:${model.active}`
      clearDraft()
      // Commit the conversation only once the viewer has accepted the file.
      setDownload(next.file, url)
      plan = next.plan
      turns.push({ text, references, reply: next.reply })
      const user = document.createElement('p'),
        answer = document.createElement('p')
      user.textContent = text || 'Use these references'
      for (const url of references) user.append(mediaPreview(url))
      answer.textContent = next.reply
      history.append(user, answer)
      el('result').hidden = false
      references = []
      attachments()
      prompt.value = feedback.textContent = ''
      prompt.placeholder = 'What should change?'
      send.textContent = 'Refine structure'
      note.classList.remove('warning')
      note.textContent = `Saved to shared library · ${model.name}`
      history.scrollTop = history.scrollHeight
      chat.scrollTop = chat.scrollHeight
    } catch (e) {
      live.restore()
      feedback.textContent = signal.aborted
        ? 'Cancelled. Your draft is ready to retry.'
        : e instanceof Error
          ? e.message
          : 'Generation failed.'
      if (pending?.state.outline) {
        const n = pending.state.pages.length
        const retained = n ? `${n} validated ${n === 1 ? 'page' : 'pages'} retained. Retry resumes this build.`
          : 'Outline retained. Retry starts at section 1, page 1.'
        feedback.textContent = `${signal.aborted ? 'Cancelled.' : feedback.textContent} ${retained}`
      }
      if (pending) {
        pending.error = feedback.textContent ?? ''
        if (!pending.ready) {
          if (streamed) candidates.push(streamed)
          for (const candidate of candidates) {
            const draft = await recoverDraft(candidate, base).catch(() => undefined)
            if (!draft) continue
            draft.plan.requirements ||= [base?.requirements, text].filter(Boolean).join('\n').slice(-4000)
            pending.partial = draft
            break
          }
          if (!pending.state.outline && candidates.length && !pending.partial) pending.candidate = candidates[0]
        }
        const local = await buildDraft(draftId, pending).then(() => true, () => false)
        await showDraft(pending, local)
      }
    } finally {
      active = undefined
      lock(false)
      clearInterval(timer)
      card.hidden = true
      send.hidden = false
      cancel.hidden = true
      if (pending?.partial && !pending.ready && !signal.aborted && !plan) viewDraft.click()
    }
  }
  let revision = 0
  return {
    importModel,
    cancel() { revision++; hideDraft(); abort() },
    update(creatures: NonNullable<Plan['creatures']>, exportFile: () => Promise<File>) {
      if (!plan) return
      plan = {...plan, creatures}
      const current = plan, token = ++revision
      setDownload()
      exportFile().then(async file => {
        const url = await dataURL(file)
        if (token === revision && current === plan) setDownload(file,url)
      }).catch(() => status('Could not update the schematic download.',true))
    },
    async save() {
      if (!plan || active) throw Error('No editable build')
      lock(true)
      try {
        await saveVersion(plan)
        if (model) draftId = `${model.id}:${model.active}`
      } finally { lock(false) }
    },
  }
}

// Bound only the outgoing context. Never mutate persisted turns or their media.
export function providerContext(turns: Turn[], current: string[]) {
  let slots = 10 - current.length, bytes = 22 * 1024 * 1024 - current.join('').length
  return turns.slice(-10).reverse().map(turn => ({...turn, references:turn.references.filter(url => {
    if (!slots || url.length > bytes) return false
    slots--; bytes -= url.length; return true
  })})).reverse()
}

export async function importedPlan(file: File) {
  const grid = await decode(file, true)
  const {width:w, height:h, length:d, ids, palette} = grid
  const plan: Plan = {size:[w,h,d], ops:[]}
  const protectedCells = await capture(grid,plan,blockState)
  for (let i=0;i<ids.length;) {
    const start=i, id=ids[i++], x=start%w, y=Math.floor(start/(w*d)), z=Math.floor(start/w)%d
    if (protectedCells.has(start)) continue
    while (i%w && ids[i]===id && !protectedCells.has(i)) i++
    if (id) plan.ops.push(['fill',palette[id],x,y,z,x+i-start-1,y,z])
    if (plan.ops.length % 1024 === 0) capacity(plan.size,plan.ops.length)
  }
  const rebuilt = await decode((await compile(plan)).file, true)
  if (grid.pasteOffset?.join() !== rebuilt.pasteOffset?.join()) throw Error('Lossy paste offset conversion')
  const ordered = (g:typeof grid) => [...g.planData!.records].sort((a,b)=>String(a.Pos).localeCompare(String(b.Pos)))
  if (!await identical({blocks:ordered(grid),actors:grid.planData!.actors}, {blocks:ordered(rebuilt),actors:rebuilt.planData!.actors}))
    throw Error('Lossy block entity conversion')
  if (ids.some((id,i)=>palette[id]!==rebuilt.palette[rebuilt.ids[i]])) throw Error('Lossy conversion')
  return plan
}
