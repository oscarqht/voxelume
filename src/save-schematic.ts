// Keep the anchor usable as a normal download when a direct save isn't available.
export function bindSave(link: HTMLAnchorElement, source: File | (() => Promise<Blob>), report: (text: string) => void) {
  const browser = window as Window & {
    showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
  }
  let saving = false
  let fallback = false
  const current = () => link.isConnected && link.onclick === save
  async function save(event: MouseEvent) {
    if (saving) return event.preventDefault()
    report('')
    if (fallback || !browser.showSaveFilePicker || window.top !== window) {
      fallback = false
      return
    }
    // Open the picker in the click gesture, before fetching a saved version.
    event.preventDefault()
    saving = true
    try {
      let handle: FileSystemFileHandle
      try {
        handle = await browser.showSaveFilePicker({ suggestedName: link.download })
      } catch (error) {
        // Only an abort from the dialog itself means the user cancelled.
        if (error instanceof DOMException && error.name === 'AbortError') return
        throw error
      }
      if (current()) report('Saving .schem…')
      let file: Blob
      try {
        file = typeof source === 'function' ? await source() : source
      } catch {
        if (current()) report('Could not load this version. Try again or refresh Saved Builds.')
        return
      }
      await writeFile(handle, file)
      if (current()) report(`Saved ${handle.name}`)
    } catch {
      fallback = true
      if (current()) report('Could not save directly. Click Download again for a browser download.')
    } finally {
      saving = false
    }
  }
  link.onclick = save
}

async function writeFile(handle: FileSystemFileHandle, file: Blob) {
  // A browser can stall even after accepting the last byte. Bound both opening
  // and closing the writer, but never time out the user's file dialog.
  const controller = new AbortController()
  const { signal } = controller
  const write = async () => {
    const writer = await handle.createWritable()
    // pipeTo aborts even a late writer when the signal has already fired.
    await file.stream().pipeTo(writer, { signal })
  }
  let timer: number | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      controller.abort()
      reject(signal.reason)
    }, 30000)
  })
  try {
    await Promise.race([write(), timeout])
  } finally {
    window.clearTimeout(timer)
  }
}
