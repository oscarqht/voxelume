import { providerIdleTimeout, providerTimeout, type Activity } from './plan-stream.ts'
import { bindLibrary, key, store } from './library.ts'
import { generate, compile, type Plan, type Turn } from './generation.ts'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

// Keep a self-contained download for browsers without a native save dialog.
function downloadURL(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function bindSave(link: HTMLAnchorElement, file: File) {
  const status = el('schem-status')
  status.hidden = true
  const browser = window as Window & {
    showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
  }
  let saving = false
  let fallback = false
  async function save(event: MouseEvent) {
    if (fallback || !browser.showSaveFilePicker || window.top !== window) {
      status.hidden = true
      fallback = false
      return
    }
    // Bypass Dia's download queue. The picker must open during the user gesture.
    event.preventDefault()
    if (saving) return
    saving = true
    status.hidden = true
    let handle: FileSystemFileHandle | undefined
    try {
      handle = await browser.showSaveFilePicker({ suggestedName: file.name })
      // pipeTo closes the destination before resolving and aborts it on read errors.
      await file.stream().pipeTo(await handle.createWritable())
      if (link.onclick !== save) return
      status.textContent = `Saved ${handle.name}`
      status.hidden = false
    } catch (error) {
      if (link.onclick !== save) return
      if (!handle && error instanceof DOMException && error.name === 'AbortError') return
      fallback = true
      status.textContent = 'Could not save directly. Click Download .schem again for a browser download.'
      status.hidden = false
    } finally {
      saving = false
    }
  }
  link.onclick = save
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

export function bindGenerator(
  showPanel: (show: boolean) => void,
  status: (text: string, temporary: boolean) => void,
  livePreview: (previous: Plan | undefined, signal: AbortSignal) => {
    update: (plan: Plan) => void; stop: () => void; restore: () => void; commit: () => void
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
  const turns: Turn[] = []
  let images: string[] = [],
    plan: Plan | undefined,
    active: AbortController | undefined
  function open(on: boolean) {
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
      ...images.map((url, i) => {
        const button = document.createElement('button'),
          img = new Image()
        img.src = url
        button.ariaLabel = `Remove reference ${i + 1}`
        button.append(img, '×')
        button.onclick = () => {
          images.splice(i, 1)
          attachments()
        }
        return button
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
  picker.onchange = async () => {
    const files = [...picker.files!]
    picker.value = ''
    feedback.textContent = ''
    if (turns.reduce((n, t) => n + t.images.length, images.length) + files.length > 10) {
      feedback.textContent = 'Limit: 10 references per chat.'
      return
    }
    lock(true)
    try {
      for (const file of files) images.push(await readImage(file))
    } catch (e) {
      feedback.textContent =
        e instanceof Error && e.constructor === Error
          ? e.message
          : 'Cannot read image. Choose another file.'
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
    bindSave(link, file)
    download.onclick = async () => {
      const picker = (window as Window & {
        showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
      }).showSaveFilePicker
      if (!picker || window.top !== window) return link.click()
      download.disabled = true
      try {
        const handle = await picker.call(window, { suggestedName: file.name })
        const writer = await handle.createWritable()
        await file.stream().pipeTo(writer)
        status(`Saved ${handle.name}`, true)
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
        status('Could not save directly. Try Download .schem in AI Generate.', true)
      } finally {
        download.disabled = false
      }
    }
  }
  const note = el('save-note')
  const library = el<HTMLButtonElement>('saved-builds')
  let group = key(), parent: string | null = null
  let title = ''
  if (!toggle.hidden && location.protocol !== 'file:') bindLibrary(library, async (row, file, restored) => {
    if (active) throw Error('Busy')
    active = new AbortController()
    try {
      const url = await downloadURL(file)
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
    setDownload()
    group = key()
    parent = null
    title = note.textContent = ''
    note.classList.remove('warning')
    plan = undefined
    turns.length = 0
    images = []
    attachments()
    history.replaceChildren()
    el('result').hidden = true
    prompt.placeholder = placeholder
    prompt.value = feedback.textContent = ''
    send.textContent = 'Generate structure'
  }
  const abort = () => active?.abort()
  cancel.onclick = abort
  send.onclick = async () => {
    const text = prompt.value.trim()
    if (!images.length && !text) {
      feedback.textContent = plan
        ? 'Describe a change or attach a reference.'
        : 'Describe a structure or attach a reference image.'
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
    const live = livePreview(plan, signal)
    try {
      const response = await generate(turns, text, images, signal, plan, update, live.update)
      live.stop()
      signal.throwIfAborted()
      waiting = false
      wait.textContent = ''
      stage.textContent = 'Building schematic'
      detail.textContent = 'Checking dimensions and placing blocks…'
      await new Promise(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
      const next = await compile(response, plan, async (block, choices) => {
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
      })
      signal.throwIfAborted()
      // Prepare a self-contained download before the click. WebKit can leave blob:
      // downloads pending after receiving every byte. Keep the schematic local.
      const url = await downloadURL(next.file)
      signal.throwIfAborted()
      stage.textContent = 'Rendering 3D preview'
      detail.textContent = `${next.plan.size.join(' × ')} blocks · ${next.plan.ops.length} operations`
      const iteration = key()
      title ||= `Build ${group.slice(0, 6).toUpperCase()}`
      let failed = false
      async function archive(snapshot: Plan, stage: 'Intermediate' | 'Completed', file?: File) {
        try {
          const id = key()
          await store({ id, group, parent, iteration, stage, name: title, plan: snapshot, image: await thumbnail(file) })
          parent = id
        } catch { failed = true }
      }
      const startOp = plan?.ops.length ?? 0
      await preview(next.file, signal)
      live.commit()
      // Commit the conversation only once the viewer has accepted the file.
      setDownload(next.file, url)
      plan = next.plan
      turns.push({ text, images, reply: next.reply })
      const user = document.createElement('p'),
        answer = document.createElement('p')
      user.textContent = text || 'Use these references'
      for (const url of images) {
        const img = new Image()
        img.src = url
        user.append(img)
      }
      answer.textContent = next.reply
      history.append(user, answer)
      el('result').hidden = false
      images = []
      attachments()
      prompt.value = feedback.textContent = ''
      prompt.placeholder = 'What should change?'
      send.textContent = 'Refine structure'
      cancel.hidden = true
      stage.textContent = 'Saving to shared library…'
      // Archive only validated history, without displaying the midpoint.
      const added = next.plan.ops.length - startOp
      if (added > 1) {
        const ops = next.plan.ops.slice(0, startOp + Math.floor(added / 2))
        const draft = await compile({ size: next.plan.size, ops }).catch(() => null)
        if (draft) await archive(draft.plan, 'Intermediate', draft.file)
      }
      await archive(next.plan, 'Completed')
      note.classList.toggle('warning', failed)
      note.textContent = failed ? 'Some versions could not be saved. Download your local .schem to keep it.'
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
      send.textContent = 'Retry'
    } finally {
      active = undefined
      lock(false)
      clearInterval(timer)
      card.hidden = true
      send.hidden = false
      cancel.hidden = true
    }
  }
  return abort
}
