const storageKey = 'voxelume.ai-provider'
const readinessURL = '/api/generate/readiness'
type Settings = { key: string; endpoint: string }

function readSettings(): Settings {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    return {
      key: typeof value?.key === 'string' ? value.key : '',
      endpoint: typeof value?.endpoint === 'string' ? value.endpoint : '',
    }
  } catch { return { key: '', endpoint: '' } }
}

export function bindProviderSettings(onChange: () => void) {
  const form = document.querySelector<HTMLFormElement>('#provider-form')!
  const key = document.querySelector<HTMLInputElement>('#provider-key')!
  const endpoint = document.querySelector<HTMLInputElement>('#provider-endpoint')!
  const status = document.querySelector<HTMLElement>('#provider-status')!
  const notice = document.querySelector<HTMLElement>('#provider-save-status')!
  // Remove obsolete credentials rather than transferring them to the new settings.
  try { localStorage.removeItem('voxelume.provider') } catch { /* Storage may be disabled. */ }
  let saved = readSettings(), ready = false, request = 0

  function fill() {
    key.value = saved.key
    endpoint.value = saved.endpoint
  }
  async function check() {
    const id = ++request
    ready = false
    status.dataset.ready = 'false'
    status.textContent = 'Checking AI provider settings…'
    onChange()
    let message = 'Could not check provider settings. Reopen AI Generate to try again.'
    try {
      const response = await fetch(readinessURL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', redirect: 'error',
        body: JSON.stringify(saved), signal: AbortSignal.timeout(10_000),
      })
      const result = await response.json()
      if (id !== request) return
      ready = response.ok && result.ready === true
      if (typeof result.message === 'string') message = result.message
    } catch { /* Keep generation disabled if readiness could not be confirmed. */ }
    if (id !== request) return
    status.dataset.ready = String(ready)
    status.textContent = message
    onChange()
  }
  function persist(next: Settings, message: string) {
    try {
      if (next.key || next.endpoint) localStorage.setItem(storageKey, JSON.stringify(next))
      else localStorage.removeItem(storageKey)
    } catch {
      notice.textContent = 'Could not update browser storage. Saved settings were not changed.'
      return
    }
    saved = next
    notice.textContent = message
    void check()
  }
  form.onsubmit = event => {
    event.preventDefault()
    persist({ key: key.value.trim(), endpoint: endpoint.value.trim() }, 'Settings saved.')
  }
  document.querySelector<HTMLButtonElement>('#provider-clear-key')!.onclick = () => {
    persist({ ...saved, key: '' }, 'Saved key cleared.')
    if (!saved.key) key.value = ''
  }
  document.querySelector<HTMLButtonElement>('#provider-clear-endpoint')!.onclick = () => {
    persist({ ...saved, endpoint: '' }, 'Saved endpoint cleared.')
    if (!saved.endpoint) endpoint.value = ''
  }
  window.addEventListener('storage', event => {
    if (event.key !== storageKey && event.key !== null) return
    saved = readSettings()
    fill()
    notice.textContent = ''
    void check()
  })
  fill()
  return { check, get ready() { return ready }, get saved() { return saved } }
}
