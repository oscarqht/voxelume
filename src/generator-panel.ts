import { CircuitError } from './circuit.ts'
import { repairCircuit } from './circuit-repair.ts'
import { interview, mechanical, preset } from './interview.ts'
import { bindSave } from './save-schematic.ts'
import { providerIdleTimeout, providerTimeout, type Activity } from './plan-stream.ts'
import { bindLibrary, key, store } from './library.ts'
import { generate, compile, recoverDraft, type Plan, type Turn } from './generation.ts'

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
  showPanel: (show: boolean) => void,
  status: (text: string, temporary: boolean) => void,
  livePreview: (previous: Plan | undefined, signal: AbortSignal) => {
    clear: () => void
    update: (plan: Plan | File) => void; stop: () => void; restore: () => void; commit: () => void
  },
  thumbnail: (file?: File) => Promise<string>,
  preview: (file: File, signal: AbortSignal) => Promise<void>,
) {
  const toggle = el('ai-toggle'),
    panel = el('ai'),
    aside = panel.closest('aside')!
  const feedback = el('feedback'),
    send = el<HTMLButtonElement>('send'),
    cancel = el('cancel'),
    picker = el<HTMLInputElement>('references'),
    prompt = el<HTMLTextAreaElement>('prompt'),
    link = el<HTMLAnchorElement>('schem'),
    download = el<HTMLButtonElement>('download-schem'),
    history = el('history')
  const choices = interview(prompt)
  const turns: Turn[] = []
  let references: string[] = [],
    plan: Plan | undefined,
    active: AbortController | undefined
  function open(on: boolean) {
    if (!on && !savedDraft) hideDraft()
    panel.hidden = !on
    aside.classList.toggle('generating', on)
    aside.ariaLabel = on ? 'AI Generate' : 'Render settings'
    showPanel(on || !matchMedia('(max-width:740px)').matches)
    aside.scrollTop = 0
  }
  toggle.onclick = () => open(Boolean(panel.hidden || aside.hidden))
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
  function lock(value: boolean) {
    library.disabled = value
    for (const control of panel.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLButtonElement | HTMLTextAreaElement
    >('input,select,button,textarea'))
      if (control !== cancel && control.id !== 'ai-close') control.disabled = value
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
    if (turns.reduce((n, t) => n + t.references.length, references.length) + files.length > 10) {
      feedback.textContent = 'Limit: 10 references per chat.'
      return
    }
    lock(true)
    try {
      // Keep room for the plan and instructions within the 24 MiB JSON limit.
      let size = [...turns.flatMap(t => t.references), ...references].reduce((n, url) => n + url.length, 0)
      for (const file of files) {
        feedback.textContent = `Preparing ${file.name}…`
        const url = await readReference(file)
        size += url.length
        if (size > 22 * 1024 * 1024) throw Error('Chat attachments too large. Use smaller files or start a new chat.')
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
      message.hidden = !text || panel.hidden || aside.hidden
      if (panel.hidden || aside.hidden) status(text, true)
      else message.textContent = text
    })
    download.onclick = () => link.click()
  }
  const recovery = el('recovery')
  const viewDraft = el<HTMLButtonElement>('draft-view')
  const draftLink = el<HTMLAnchorElement>('draft-download')
  let savedDraft: { plan: Plan; file: File; request: string; error: string } | undefined
  let draftView: ReturnType<typeof livePreview> | undefined
  function hideDraft() {
    draftView?.restore()
    draftView = undefined
    viewDraft.textContent = 'Preview draft'
  }
  function clearDraft() {
    hideDraft()
    savedDraft = undefined
    recovery.hidden = true
    draftLink.removeAttribute('href')
  }
  viewDraft.onclick = () => {
    if (draftView) return hideDraft()
    if (!savedDraft) return
    draftView = livePreview(plan, new AbortController().signal)
    draftView.update(savedDraft.file)
    viewDraft.textContent = 'Close preview'
  }
  const note = el('save-note')
  const library = el<HTMLButtonElement>('saved-builds')
  let group = key(), parent: string | null = null
  let title = ''
  if (!toggle.hidden && location.protocol !== 'file:') bindLibrary(library, async (row, file, restored) => {
    if (active) throw Error('Busy')
    hideDraft()
    active = new AbortController()
    try {
      const url = await dataURL(file)
      await preview(file, active.signal)
      el('restart').click()
      group = row.group
      parent = row.id
      title = row.name
      plan = restored
      setDownload(file, url)
      el('result').hidden = false
      prompt.placeholder = 'What should change?'
      send.textContent = 'Refine structure'
      note.textContent = `Opened ${row.name} · v${row.id.slice(0, 8)}`
      open(true)
    } finally { active = undefined }
  })
  const placeholder = prompt.placeholder
  el('restart').onclick = () => {
    clearDraft()
    setDownload()
    group = key()
    parent = null
    title = note.textContent = ''
    note.classList.remove('warning')
    plan = undefined
    choices.clear()
    turns.length = 0
    references = []
    attachments()
    history.replaceChildren()
    el('result').hidden = true
    prompt.placeholder = placeholder
    prompt.value = feedback.textContent = ''
    send.textContent = 'Generate structure'
  }
  const abort = () => active?.abort()
  cancel.onclick = abort
  send.onclick = () => run()
  el('draft-discard').onclick = clearDraft
  el('draft-continue').onclick = () => run(savedDraft)
  async function run(resume?: typeof savedDraft) {
    const base = resume?.plan ?? plan
    const text = choices.resolve(prompt.value.trim() || resume?.request || '', base?.requirements)
    if (text === undefined) {
      if (!base && !draftView && (prompt.value.trim() || references.length)) {
        draftView = livePreview(undefined, new AbortController().signal)
        draftView.clear()
      }
      feedback.textContent = 'Answer each question, then continue.'
      return
    }
    if (!references.length && !text) {
      feedback.textContent = plan
        ? 'Describe a change or attach a reference.'
        : 'Describe a structure or attach an image or video.'
      return
    }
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
    let waiting = true
    const limits = `Provider limits: ${providerTimeout / 60_000} min total, ${providerIdleTimeout / 60_000} min idle.`
    const tick = () => {
      const now = performance.now()
      const seconds = Math.floor((now - start) / 1000)
      elapsed.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
      if (!waiting) return
      const quiet = Math.floor((now - lastUpdate) / 1000)
      wait.textContent = quiet >= 15
        ? `No new output for ${quiet}s. ${limits}`
        : limits
    }
    const update = (info: Activity) => {
      if (signal.aborted) return
      lastUpdate = performance.now()
      const label = !info.characters ? 'Provider connected' : plan ? 'Drafting changes' : 'Drafting structure'
      if (stage.textContent !== label) stage.textContent = label
      detail.textContent = !info.characters ? 'Waiting for the first part of the plan…' : [
        info.dimensions && `${info.dimensions} blocks`,
        info.operations ? `${info.operations} build operation${info.operations === 1 ? '' : 's'}`
          : `${info.characters.toLocaleString()} characters received`,
        info.material && `Latest: ${info.material}`,
      ].filter(Boolean).join(' · ')
      tick()
    }
    stage.textContent = plan ? 'Requesting changes' : 'Requesting a build plan'
    detail.textContent = 'Waiting for the AI provider. This can take a few minutes.'
    card.hidden = false
    tick()
    const timer = window.setInterval(tick, 1000)
    aside.scrollTop = aside.scrollHeight
    hideDraft()
    const live = livePreview(base, signal)
    if (!base) live.clear()
    let streamed: Plan | undefined
    const candidates: Plan[] = []
    try {
      const local = !base && !references.length && preset(text)
      const request = resume
        ? `Continue this unfinished plan. Preserve existing work; supply only corrective and missing operations. Last error: ${resume.error}\n${text}`
        : text
      const response = local || await generate(turns, request, references, signal, base, update, partial => {
        streamed = partial
        live.update(partial)
      })
      live.stop()
      signal.throwIfAborted()
      waiting = false
      wait.textContent = ''
      stage.textContent = 'Building schematic'
      detail.textContent = 'Checking dimensions and placing blocks…'
      await new Promise(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
      const assemble = async (response: Plan, requirePiston = false) => {
        candidates.push(response)
        if (mechanical.test(text) && !base?.ops.some(op => /piston|redstone_lamp/.test(op[1])) && !response?.ops?.some((op: unknown[]) => /piston|redstone_lamp/.test(String(op[1]))))
          throw new CircuitError('No working mechanism was supplied. Try a piston door, a switch lamp or a retractable floor.')
        return compile(response, base, async (block, choices) => {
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
          aside.scrollTop = aside.scrollHeight
          select.focus()
          return new Promise<string>((resolve, reject) => {
            const stop = () => reject(signal.reason)
            signal.addEventListener('abort', stop, { once: true })
            apply.onclick = () => {
              signal.removeEventListener('abort', stop)
              resolve(select.value)
            }
          }).finally(() => wait.replaceChildren())
        }, requirePiston || !!resume?.plan.ops.some(op => /^(sticky_)?piston(\[|$)/.test(op[1])))
      }
      const next = local ? await assemble(response) : await repairCircuit(
        response, base, signal, assemble, async (instruction, status, reason) => {
          stage.textContent = status
          detail.textContent = reason
          waiting = true
          lastUpdate = performance.now()
          const repaired = await generate(turns, `${request}\n${instruction}`, references, signal, base, info => {
            update(info)
            stage.textContent = status
          })
          waiting = false
          wait.textContent = ''
          stage.textContent = 'Checking repaired circuit'
          return repaired
        },
      )
      signal.throwIfAborted()
      // Prepare a self-contained download before the click. WebKit can leave blob:
      // downloads pending after receiving every byte. Keep the schematic local.
      const url = await dataURL(next.file)
      signal.throwIfAborted()
      stage.textContent = 'Rendering 3D preview'
      detail.textContent = `${next.plan.size.join(' × ')} blocks · ${next.plan.ops.length} operations`
      const iteration = key()
      title ||= `Build ${group.slice(0, 6).toUpperCase()}`
      await preview(next.file, signal)
      signal.throwIfAborted()
      live.commit()
      clearDraft()
      // Commit the conversation only once the viewer has accepted the file.
      setDownload(next.file, url)
      if (mechanical.test(text) || base?.requirements) next.plan.requirements = [base?.requirements, text === resume?.request ? '' : text].filter(Boolean).join('\n').slice(-4000)
      choices.clear()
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
      cancel.hidden = true
      stage.textContent = 'Saving to shared library…'
      let failed = false
      try {
        const id = key()
        await store({ id, group, parent, iteration, stage: 'Completed', name: title, plan: next.plan, image: await thumbnail() })
        parent = id
      } catch { failed = true }
      note.classList.toggle('warning', failed)
      note.textContent = failed ? 'This version could not be saved. Download your local .schem to keep it.'
        : `Saved to shared library · ${title}`
      history.scrollTop = history.scrollHeight
      aside.scrollTop = aside.scrollHeight
    } catch (e) {
      live.restore()
      feedback.textContent = signal.aborted
        ? 'Cancelled. Your draft is ready to retry.'
        : e instanceof Error
          ? e.message
          : 'Generation failed.'
      if (!signal.aborted) {
        // Prefer the user's original draft over a failed, possibly simplified repair.
        if (streamed) candidates.push(streamed)
        for (const candidate of candidates) {
          const draft = await recoverDraft(candidate, base).catch(() => undefined)
          if (!draft) continue
          const url = await dataURL(draft.file).catch(() => '')
          if (!url || signal.aborted) break
          draft.plan.requirements = [base?.requirements, text].filter(Boolean).join('\n').slice(-4000)
          savedDraft = { ...draft, request: text, error: feedback.textContent ?? '' }
          draftLink.href = url
          draftLink.download = draft.file.name
          recovery.hidden = false
          break
        }
      }
      send.textContent = 'Retry'
    } finally {
      active = undefined
      lock(false)
      clearInterval(timer)
      card.hidden = true
      send.hidden = false
      cancel.hidden = true
      if (savedDraft && !signal.aborted && !plan) viewDraft.click()
    }
  }
  return () => { hideDraft(); abort() }
}
