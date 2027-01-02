import { contract } from './circuit-check.ts'
import { bindProviderSettings } from './provider-settings.ts'
import { importedPlan } from './generation-input.ts'
import { buildDraft, type BuildDraft } from './build-drafts.ts'
import { bindSave } from './save-schematic.ts'
import { lines } from './plan-stream.ts'
import { jobActive, type JobSnapshot, type ModelJob } from './model-job.ts'
import { bindLibrary, key, loadModel, store, type Model } from './library.ts'
import { type Plan } from './generation.ts'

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
    cancel = el('cancel'),
    picker = el<HTMLInputElement>('references'),
    prompt = el<HTMLTextAreaElement>('prompt'),
    link = el<HTMLAnchorElement>('schem'),
    download = el<HTMLButtonElement>('download-schem'),
    history = el('history')
  let references: string[] = [],
    plan: Plan | undefined,
    active: AbortController | undefined
  function open(on: boolean) {
    if (!on && !pending?.partial) hideDraft()
    panel.hidden = !on
    toggle.ariaExpanded = String(on)
    onChatChange(on)
    chat.scrollTop = 0
    if (on) void provider?.check()
  }
  toggle.onclick = () => open(Boolean(panel.hidden))
  el('ai-close').onclick = () => open(false)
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
  function updateSubmitControls() {
    send.disabled = el<HTMLButtonElement>('draft-continue').disabled = !!active || library.disabled || !!blocked || !provider?.ready ||
      !!(current && jobActive(current.status))
    retryButton.disabled = send.disabled
    if (current && current.status !== 'completed') send.disabled = el<HTMLButtonElement>('draft-continue').disabled = true
    if (staleModel) send.disabled = retryButton.disabled = true
  }
  function lock(value: boolean, watching = false) {
    library.disabled = value && !watching
    updateCoverButton()
    for (const control of panel.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLButtonElement | HTMLTextAreaElement
    >('input,select,button,textarea'))
      if (control !== cancel && control.id !== 'ai-close' && control.id !== 'job-check' && !control.closest('.ml-tools, #provider-settings')) control.disabled = value
    updateSubmitControls()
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
    el('draft-continue').textContent = 'Submit draft request to server'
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
    cover.disabled = savingCover || library.disabled || !!active || !!draftView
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
  const cost = el('repair-cost')
  const showCost = () => { cost.hidden = !plan?.circuitIntent && !contract(prompt.value).required && !/redstone|紅石|红石/i.test(prompt.value) }
  prompt.addEventListener('input', showCost)
  const card = el('build-progress'), stage = el('build-stage'), detail = el('build-detail')
  const wait = el('build-wait'), elapsed = el('elapsed'), reply = el('build-reply')
  const discardButton = el<HTMLButtonElement>('job-discard')
  let live: ReturnType<typeof livePreview> | undefined
  function restoreSaved() {
    live?.restore()
    live = undefined
  }
  const retryButton = el<HTMLButtonElement>('job-retry'), checkButton = el<HTMLButtonElement>('job-check')
  let current: ModelJob | null = null, staleModel = false, actionPending = false
  let displayedReplacement: string | undefined
  const api = '/api/models/job'
  const provider = !toggle.hidden && location.protocol !== 'file:' ? bindProviderSettings(updateSubmitControls) : undefined
  const checking = () => {
    card.hidden = false
    card.classList.add('checking')
    stage.textContent = 'Checking generation status…'
    detail.textContent = wait.textContent = reply.textContent = elapsed.textContent = ''
  }
  async function display(row: Model, file: File | undefined, signal: AbortSignal, preserveRotation = false) {
    blocked = row.version !== row.active ? 'Preview only. Restore or duplicate this version to edit.' : ''
    plan = row.plan ?? undefined
    if (file) {
      // Update conversation independently from WebGL/file rendering.
      prompt.placeholder = 'What should change?'
      if (!plan && row.imported && !blocked) {
        try { plan = await importedPlan(file) }
        catch { blocked = 'View only: unsupported blocks, extra data or plan limits. Original preserved.' }
      }
    }
    signal.throwIfAborted()
    history.replaceChildren()
    for (const turn of row.turns) {
      const user = document.createElement('p'), answer = document.createElement('p')
      user.textContent = turn.text || 'Use these references'
      for (const url of turn.references) user.append(mediaPreview(url))
      answer.textContent = turn.reply
      history.append(user, answer)
    }
    if (model) Object.assign(model, row)
    else model = row
    clearDraft()
    draftId = `${row.id}:${row.active ?? 'new'}`
    history.scrollTop = history.scrollHeight
    if (file) {
      setDownload(file, await dataURL(file))
      el('result').hidden = false
      await preview(file, signal, preserveRotation).catch(() => {
        if (!signal.aborted) status('The saved schematic is available to download, but its 3D preview did not load.', true)
      })
    }
  }
  let importModel: ((file: File) => void) | undefined
  if (!toggle.hidden && location.protocol !== 'file:') {
    const entry = new URL(location.href)
    if (entry.searchParams.get('model')) {
      if (entry.searchParams.get('startWithAI') === '1') {
        entry.searchParams.delete('startWithAI')
        window.history.replaceState(window.history.state, '', entry)
        open(true)
      }
      checking()
      lock(true)
    }
    importModel = bindLibrary(library, thumbnail, async (row, file) => {
      restoreSaved()
      current = null
      active = new AbortController()
      try {
        await display(row, file, active.signal)
        feedback.textContent = blocked
        if (!blocked) {
          // Keep pre-upgrade browser drafts accessible; new attempts run on the server.
          pending = await buildDraft(draftId).catch(() => undefined)
          if (pending) await showDraft(pending, true)
        }
      } finally { active = undefined; lock(false) }
      if (!blocked || row.version === row.active) void watch()
      else card.hidden = true
    })
  }
  async function saveVersion(plan: Plan) {
    if (!model || blocked) throw Error(blocked || 'Open a Model first.')
    const version = key()
    const result = await store({action:'save',id:model.id,rev:model.rev,parent:model.active,version,plan,image:await thumbnail()})
    model.rev = result.rev
    model.active = model.version = version
  }
  async function postJob(body: object) {
    const response = await fetch(api, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(30_000), body: JSON.stringify({ ...body, id: model?.id }) })
    const value = await response.json()
    if (!response.ok) throw Error(value.error || 'Generation request failed.')
  }
  async function sendAction(body: object, after?: () => void) {
    if (!model || actionPending) return
    actionPending = true
    feedback.textContent = ''
    try { await postJob(body); after?.() }
    catch (error) {
      feedback.textContent = error instanceof Error ? error.message : 'Could not confirm the action.'
      // A missing response does not justify replaying the write.
      checkButton.hidden = false
    } finally { actionPending = false }
  }
  cancel.onclick = () => {
    if (current && jobActive(current.status)) void sendAction({ action: 'cancel', job: current.id })
  }
  checkButton.onclick = () => { if (staleModel || active) location.reload(); else void watch() }
  send.onclick = () => void run(false)
  discardButton.onclick = () => {
    if (!model || !current || active || actionPending || !confirm('Discard this generation draft? Saved versions will not change.')) return
    void sendAction({ action: 'discard', job: current.id, rev: model.rev }, () => {
      restoreSaved()
      prompt.value = ''
      references = []
      attachments()
      current = null
      void watch()
    })
  }
  retryButton.onclick = () => void run(true)
  async function run(retry: boolean) {
    if (!model || !provider?.ready || blocked || active || actionPending) return
    const text = prompt.value.trim()
    if (!retry && current && current.status !== 'completed') return
    if (!retry && !text && !references.length) {
      feedback.textContent = 'Describe a structure or change, or attach an image or video.'
      return
    }
    if (retry && (!current || staleModel)) return
    lock(true)
    note.textContent = ''
    await sendAction({ rev: model.rev, provider: provider.saved, ...(retry
      ? { action: 'retry', job: current!.id } : { action: 'start', text, references }) }, () => {
      hideDraft()
      void watch()
    })
    if (!active) lock(false)
  }
  el('draft-discard').onclick = async () => {
    lock(true)
    try { await buildDraft(draftId, null); clearDraft() }
    catch { feedback.textContent = 'Could not remove the old browser draft.' }
    finally { lock(false) }
  }
  el('draft-continue').onclick = () => {
    if (!pending) return
    prompt.value = pending.text
    references = pending.refs.slice()
    attachments()
    void run(false)
  }
  function replacement(job: ModelJob) {
    const choice = job.replacement
    if (displayedReplacement === choice?.token) return
    displayedReplacement = choice?.token
    wait.replaceChildren()
    if (!choice) return
    const select = document.createElement('select'), apply = document.createElement('button')
    select.ariaLabel = 'Replacement block'
    select.add(new Option('Choose a block…', ''))
    for (const name of choice.choices) select.add(new Option(name, name))
    apply.type = 'button'
    apply.textContent = 'Replace and continue'
    apply.disabled = true
    select.onchange = () => { apply.disabled = !select.value }
    apply.onclick = () => void sendAction({ action: 'replace', job: job.id, token: choice.token, block: select.value })
    wait.append(select, apply)
  }
  async function watch() {
    if (!model || active) return
    const viewer = active = new AbortController(), { signal } = viewer
    lock(true, true)
    checking()
    feedback.textContent = ''
    checkButton.textContent = 'Check generation status'
    discardButton.hidden = retryButton.hidden = checkButton.hidden = true
    let latest = '', previewSeq = -1, reconnecting = false, errors = 0
    displayedReplacement = undefined
    const clock = window.setInterval(() => {
      if (current && jobActive(current.status)) {
        const seconds = Math.max(0, Math.floor((Date.now() - current.started) / 1000))
        elapsed.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
      }
    }, 500)
    try {
      while (!signal.aborted) {
        try {
          const connection = AbortSignal.any([signal, AbortSignal.timeout(75_000)])
          const response = await fetch(`${api}?id=${model.id}&stream=1`, { signal: connection, cache: 'no-store' })
          if (!response.ok || !response.body) throw Error('Could not connect to generation status.')
          for await (const line of lines(response.body, 12 * 1024 * 1024)) {
            signal.throwIfAborted()
            const event = JSON.parse(line)
            if (event.error) throw Error(event.error)
            if (reconnecting && feedback.textContent?.startsWith('Reconnecting')) feedback.textContent = ''
            reconnecting = false
            if (event.keepalive) continue
            const { job, active: saved, rev }: JobSnapshot = event
            card.classList.remove('checking')
            staleModel = model.rev !== rev
            const compatible = job && !staleModel && job.rev === model.rev && job.parent === model.active
            if (!job || (job.status !== 'completed' && !compatible)) restoreSaved()
            if (compatible && job.preview === null && live) {
              restoreSaved()
              previewSeq = job.previewSeq
            }
            const circuitJob = /circuit/i.test(`${job?.message} ${job?.activity?.stage}`) || !!plan?.circuitIntent
            if (compatible && (!circuitJob || jobActive(job.status)) && job.preview && (current?.id !== job.id || previewSeq !== job.previewSeq)) {
              hideDraft()
              if (!live) {
                live = livePreview(plan, signal)
                if (!plan) live.clear()
              }
              previewSeq = job.previewSeq
              live.update(job.preview.plan, job.preview.originalSize)
            }
            if (!job || !jobActive(job.status)) {
              current = job
              if (job?.status === 'completed') {
                if (model.version !== saved || staleModel) {
                  const loaded = await loadModel(model.id, '', signal)
                  live?.stop()
                  await display(loaded.model, loaded.file, signal, true)
                  staleModel = false
                }
                live?.commit()
                live = undefined
                if (saved === job.id) note.textContent = `Saved to shared library · ${model.name}` + (job.message?.startsWith('Circuit passed') ? ` · ${job.message}` : '')
                references = []
                attachments()
                prompt.value = ''
              } else if (job) {
                if (circuitJob) restoreSaved()
                retryButton.textContent = circuitJob ? 'Continue repair' : 'Retry build'
                feedback.textContent = job.message ?? 'Generation did not finish.'
                discardButton.hidden = staleModel
                retryButton.hidden = !compatible
                if (!compatible && !staleModel) feedback.textContent += ' The model changed. Discard this draft to start again.'
                checkButton.hidden = !staleModel
                if (staleModel) checkButton.textContent = 'Reopen latest Model'
                prompt.value = job.text
              } else feedback.textContent = blocked
              return
            }
            const key = `${job.id}:${job.seq}:${rev}`
            if (latest === key) continue
            latest = key
            current = job
            errors = 0
            card.hidden = false
            send.hidden = true
            cancel.hidden = job.status === 'cancelling'
            recovery.hidden = true
            if (job.text) prompt.value = job.text
            showCost()
            const info = job.activity
            stage.textContent = job.status === 'replacement' ? 'Choose a replacement' :
              job.status === 'cancelling' ? 'Cancelling…' : info?.stage ?? 'Generating'
            detail.textContent = job.replacement ? `Unsupported block: ${job.replacement.block}. Replace all uses without regenerating.` :
              [info?.detail, info?.dimensions && `${info.dimensions} blocks`, info?.operations && `${info.operations} operation${info.operations === 1 ? '' : 's'}`,
                info?.material && `Latest: ${info.material}`,
                info?.checkedPages ? `${info.checkedPages} pages checked` : '', info?.characters ?
                  `${info.characters.toLocaleString()} characters received` : ''].filter(Boolean).join(' · ')
            reply.textContent = info?.text ?? ''
            replacement(job)
          }
        } catch (error) {
          if (signal.aborted) return
          if (++errors >= 3) throw error
        }
        if (!signal.aborted) {
          reconnecting = true
          feedback.textContent = 'Reconnecting to the server. The build can continue without this tab.'
          await new Promise(resolve => setTimeout(resolve, errors ? 900 * errors : 100))
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        feedback.textContent = `${error instanceof Error ? error.message : 'Could not check the build.'} Check status to reconnect.`
        checkButton.hidden = false
      }
    } finally {
      if (active === viewer) {
        active = undefined
        lock(false)
        card.hidden = true
        send.hidden = !!current && current.status !== 'completed'
        prompt.readOnly = send.hidden
        cancel.hidden = !current || !jobActive(current.status) || current.status === 'cancelling'
        wait.replaceChildren()
        card.classList.remove('checking')
      }
      clearInterval(clock)
    }
  }
  let revision = 0
  return {
    importModel,
    cancel() { revision++; restoreSaved(); hideDraft(); active?.abort() },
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

export { importedPlan, providerContext } from './generation-input.ts'
