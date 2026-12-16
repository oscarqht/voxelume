import { fetchModels } from './models.ts'
import { generate, compile, type Plan, type Turn } from './generation.ts'

const storage = 'voxelume.provider'
const defaults = { endpoint: 'https://api.openai.com/v1', model: '', effort: '', key: '' }
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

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
  preview: (file: File, signal: AbortSignal) => Promise<void>,
) {
  const toggle = el('ai-toggle'),
    panel = el('ai'),
    aside = panel.closest('aside')!
  const details = el<HTMLDetailsElement>('provider'),
    endpoint = el<HTMLInputElement>('endpoint'),
    choice = el<HTMLSelectElement>('model-choice'),
    effort = el<HTMLSelectElement>('effort'),
    model = el<HTMLInputElement>('model'),
    key = el<HTMLInputElement>('api-key')
  const feedback = el('feedback'),
    send = el<HTMLButtonElement>('send'),
    cancel = el('cancel'),
    picker = el<HTMLInputElement>('references'),
    prompt = el<HTMLTextAreaElement>('prompt'),
    link = el<HTMLAnchorElement>('schem'),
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
    if (on && settings().key && !active) refreshModels()
  }
  toggle.onclick = () => open(Boolean(panel.hidden || aside.hidden))
  el('ai-close').onclick = () => open(false)
  const settings = () => ({
    endpoint: endpoint.value.trim(),
    model: choice.value || model.value.trim(),
    effort: effort.value,
    key: key.value.trim(),
  })
  function destination() {
    let host = 'the configured provider'
    try {
      host = new URL(endpoint.value).host || host
    } catch {
      /* Incomplete URL while editing. */
    }
    el('destination').textContent = host
  }
  const catalogStatus = el('model-status')
  let catalogRequest: AbortController | undefined
  let pendingRefresh: number | undefined
  function stopDiscovery() {
    clearTimeout(pendingRefresh)
    catalogRequest?.abort()
    catalogStatus.textContent = ''
  }
  function setModels(ids: string[], selected: string) {
    choice.replaceChildren(...ids.map((id) => new Option(id, id)), new Option('Custom model…', ''))
    choice.value = ids.includes(selected) ? selected : ''
    el('custom-model').hidden = Boolean(choice.value)
    model.value = choice.value ? '' : selected
  }
  async function refreshModels() {
    stopDiscovery()
    const { endpoint, key } = settings()
    catalogRequest = new AbortController()
    const { signal } = catalogRequest
    let timeout: AbortSignal | undefined
    catalogStatus.textContent = 'Loading models…'
    try {
      timeout = AbortSignal.timeout(15000)
      const ids = await fetchModels(endpoint, key, AbortSignal.any([signal, timeout]))
      if (signal.aborted) return
      const selected = settings().model
      setModels(ids, selected || ids[0])
      if (!selected) persist(false)
      catalogStatus.textContent = choice.value
        ? 'Latest variants listed. Check vision support with your provider.'
        : 'Saved ID kept as custom. Choose a listed model to switch.'
    } catch (error) {
      if (signal.aborted) return
      const reason = timeout?.aborted
        ? 'Model discovery timed out after 15 seconds. Try Refresh models.'
        : error instanceof Error
          ? error.message
          : 'Models unavailable.'
      catalogStatus.textContent = `${reason} You can enter a custom ID.`
    }
  }
  el('refresh-models').onclick = refreshModels
  function restore(value = defaults) {
    stopDiscovery()
    endpoint.value = value.endpoint
    setModels([], value.model)
    effort.value = value.effort ?? ''
    if (effort.selectedIndex < 0) effort.value = ''
    key.value = value.key
    details.open = !key.value
    destination()
  }
  try {
    restore(JSON.parse(localStorage.getItem(storage) || 'null') ?? defaults)
  } catch {
    restore()
  }
  function persist(clear: boolean) {
    destination()
    try {
      if (clear) localStorage.removeItem(storage)
      else localStorage.setItem(storage, JSON.stringify(settings()))
    } catch {
      feedback.textContent = 'Browser storage unavailable. Settings could not be updated.'
    }
  }
  for (const field of [endpoint, choice, model, effort, key])
    field.oninput = () => {
      if (field === choice) el('custom-model').hidden = Boolean(choice.value)
      if (field === endpoint || field === key) {
        stopDiscovery()
        if (field === endpoint) key.value = ''
        setModels([], field === endpoint ? '' : settings().model)
        if (settings().key && settings().endpoint)
          pendingRefresh = window.setTimeout(refreshModels, 600)
      }
      persist(false)
    }
  el('forget').onclick = () => {
    restore()
    persist(true)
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
  const placeholder = prompt.placeholder
  el('restart').onclick = () => {
    URL.revokeObjectURL(link.href)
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
    if (!images.length && (!plan || !text)) {
      feedback.textContent = plan
        ? 'Describe a change or attach a reference.'
        : 'Add at least one reference image.'
      return
    }
    stopDiscovery()
    active = new AbortController()
    const { signal } = active
    lock(true)
    cancel.hidden = false
    send.hidden = true
    details.open = false
    feedback.className = 'busy'
    feedback.textContent = plan ? 'Refining structure…' : 'Generating from references…'
    try {
      const response = await generate(settings(), turns, text, images, signal, plan)
      signal.throwIfAborted()
      feedback.textContent = 'Building 3D preview…'
      const next = await compile(response, plan)
      signal.throwIfAborted()
      await preview(next.file, signal)
      // Commit the conversation only once the viewer has accepted the file.
      if (plan) URL.revokeObjectURL(link.href)
      link.href = URL.createObjectURL(next.file)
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
      history.scrollTop = history.scrollHeight
      aside.scrollTop = aside.scrollHeight
    } catch (e) {
      feedback.textContent = signal.aborted
        ? 'Cancelled. Your draft is ready to retry.'
        : e instanceof Error
          ? e.message
          : 'Generation failed.'
      send.textContent = 'Retry'
    } finally {
      active = undefined
      lock(false)
      feedback.className = ''
      send.hidden = false
      cancel.hidden = true
    }
  }
  return abort
}
