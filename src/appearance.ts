export type Appearance = Record<string, number | string | boolean>

// Library navigation opens a new document. Bind every request to this model, not its version.
export function bindAppearance(id: string, snapshot: () => Appearance, apply: (values: Appearance) => void) {
  const url = `/api/models?id=${encodeURIComponent(id)}&part=appearance`
  const panel = document.querySelector('aside')!
  const warning = document.createElement('p')
  warning.setAttribute('role', 'alert')
  warning.hidden = true
  panel.querySelector('#pack-status')!.after(warning)
  function warn(message: string) {
    warning.textContent = message
    warning.hidden = !message
  }
  let ready = false, busy = false, dirty = false, timer = 0
  // undefined keeps the stored asset; null explicitly deletes it.
  let asset: File | null | undefined
  let texture: File | undefined
  async function flush() {
    clearTimeout(timer)
    if (!dirty || busy) return
    busy = true
    dirty = false
    const upload = asset
    const headers = new Headers({ 'X-Settings': JSON.stringify(snapshot()) })
    if (upload !== undefined) headers.set('X-Pack', encodeURIComponent(upload?.name ?? ''))
    try {
      const response = await fetch(url, {
        method: 'PUT', headers, body: upload, keepalive: !upload || upload.size <= 60000,
      })
      if (!response.ok) throw Error()
      if (asset === upload) asset = undefined
      warn('')
    } catch {
      warn('Render changes not saved. Check your connection and edit again to retry.')
    } finally {
      busy = false
      if (dirty) void flush()
    }
  }
  function change(file?: File | null) {
    if (!ready) return
    if (file !== undefined) {
      asset = file
      texture = file ?? undefined
    }
    dirty = true
    clearTimeout(timer)
    if (file !== undefined) void flush()
    else timer = window.setTimeout(flush, 180)
  }
  // A large upload or queued write cannot be handed to keepalive on navigation.
  window.addEventListener('beforeunload', event => {
    if (busy && (dirty || (asset?.size ?? 0) > 60000)) event.preventDefault()
  })
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => { if (document.hidden) void flush() })
  panel.addEventListener('change', event => {
    if (!(event.target instanceof HTMLInputElement && event.target.type === 'range')) void flush()
  })
  panel.addEventListener('pointerup', () => void flush())
  async function restore() {
    panel.inert = true
    ready = false
    try {
      const response = await fetch(url, { cache: 'no-store' })
      if (!response.ok || !response.headers.has('X-Settings')) throw Error()
      const settings = JSON.parse(response.headers.get('X-Settings')!)
      const name = response.headers.get('X-Pack')
      texture = name ? new File([await response.blob()], decodeURIComponent(name)) : undefined
      if (settings) apply(settings)
      ready = true
      warn('')
    } catch {
      warn('Could not load render settings. Changes will not save until you reopen this build.')
    } finally { panel.inert = false }
  }
  const loaded = restore()
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload() })
  return { change, loaded, get texture() { return texture } }
}
