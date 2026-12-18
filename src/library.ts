import { bindSave } from './save-schematic.ts'
import type { Plan } from './generation.ts'

interface Version {
  id: string
  group: string
  iteration: string
  parent: string | null
  name: string
  created: number
  size: number[]
  stage: 'Completed'
}

// getRandomValues also works over HTTP on a local network.
export function key() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (n, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0')).join('')
}
const endpoint = '/api/builds'
const part = (id: string, type: string) => `${endpoint}?id=${id}&part=${type}`
async function request(url: string, method = 'GET', data?: unknown) {
  const response = await fetch(url, {
    method, signal: AbortSignal.timeout(15000), cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  if (!response.ok) throw Error('Library request failed')
  return response
}
export const store = (data: Omit<Version, 'created' | 'size'> & { plan: Plan; image: string }) =>
  request(endpoint, 'POST', data)

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const element = document.createElement(tag)
  element.textContent = text
  return element
}
function button(text: string, action: () => void, style = '') {
  const b = node('button', text)
  b.className = style
  b.onclick = action
  return b
}

export function bindLibrary(toggle: HTMLButtonElement, restore: (v: Version, file: File, plan: Plan) => Promise<void>) {
  const dialog = node('dialog')
  dialog.id = 'library'
  dialog.setAttribute('aria-label', 'Saved Builds')
  const heading = node('h2'), bar = node('div'), message = node('p'), grid = node('div')
  message.setAttribute('role', 'status')
  bar.append(heading, button('Close', () => dialog.close()))
  dialog.append(bar, node('p', 'Shared with everyone on this server · Newest first'), message, grid)
  document.body.append(dialog)
  toggle.hidden = false
  toggle.onclick = () => { dialog.showModal(); refresh() }
  let rows: Version[] = []
  let busy = false
  dialog.oncancel = event => { if (busy) event.preventDefault() }
  async function run(task: () => Promise<void>) {
    if (busy) return
    busy = dialog.inert = true
    try { await task() }
    catch {
      message.replaceChildren('Could not access Saved Builds. ', button('Retry loading', () => refresh()))
    } finally { busy = dialog.inert = false }
  }
  function refresh() {
    return run(async () => {
      heading.textContent = 'Saved Builds'
      grid.replaceChildren()
      message.textContent = 'Loading builds…'
      rows = await (await request(endpoint)).json()
      render()
    })
  }
  function render(group?: string, notice = '') {
    const groups: Record<string, Version[]> = Object.create(null)
    for (const row of rows) (groups[row.group] ??= []).push(row)
    const history = group && groups[group]
    const visible = history || Object.values(groups).map(list => list![0])
    heading.replaceChildren(...(history ? [button('← All builds', () => render()), ' Version history'] : ['Saved Builds']))
    message.textContent = rows.length ? notice : 'No saved builds yet. Generate a structure to save it here automatically.'
    grid.replaceChildren()
    for (const v of visible) {
      const card = node('article'), image = node('img'), actions = node('div')
      image.src = part(v.id, 'image')
      image.alt = `${v.name} preview`
      image.loading = 'lazy'
      const stamp = new Date(v.created).toLocaleString()
      const label = node('small', `${v.stage} · v${v.id.slice(0, 8)}`)
      card.append(image, label, node('h3', v.name), node('p', `${stamp} · ${v.size.join(' × ')}`))
      if (history) {
        const iterations = [...new Set(history.map(row => row.iteration))].reverse()
        card.append(node('p', `Iteration ${iterations.indexOf(v.iteration) + 1}${v.parent ? ' · from v' + v.parent.slice(0, 8) : ''}`))
      } else {
        const count = groups[v.group]!.length
        card.append(button(`Version history (${count})`, () => render(v.group), 'versions'))
      }
      const download = node('a', 'Download')
      download.href = part(v.id, 'file')
      download.download = v.name + '.schem'
      const load = async () => {
        const response = await request(download.href)
        const blob = await response.blob()
        if (!blob.size || blob.type !== 'application/octet-stream') throw Error('Invalid build response')
        return new File([blob], download.download, { type: blob.type })
      }
      bindSave(download, load, text => { message.textContent = text })
      const open = () => run(async () => {
        message.textContent = 'Opening version…'
        const file = await load()
        await restore(v, file, await (await request(part(v.id, 'plan'))).json())
        dialog.close()
      })
      function edit(remove: boolean) {
        const input = node('input')
        input.value = v.name
        input.maxLength = 80
        input.ariaLabel = 'Version name'
        const submit = () => run(async () => {
          const name = input.value.trim()
          if (!remove && (!name || /[\\/]/.test(name))) {
            message.textContent = 'Enter a name without slashes.'
            return
          }
          await request(endpoint, remove ? 'DELETE' : 'PATCH', { id: v.id, name })
          if (remove) rows = rows.filter(row => row !== v)
          else v.name = name
          render(group, remove ? 'Version deleted.' : 'Version renamed.')
        })
        actions.replaceChildren(remove ? node('p', 'Delete this version for everyone? This cannot be undone.') : input,
          button('Cancel', () => render(group)), button(remove ? 'Confirm delete' : 'Save name', submit, remove ? 'danger' : 'primary'))
        if (!remove) { input.select(); input.onkeydown = e => { if (e.key === 'Enter') submit() } }
      }
      actions.append(button('Open', open, 'primary'), download, button('Rename', () => edit(false)), button('Delete', () => edit(true), 'danger'))
      card.append(actions)
      grid.append(card)
    }
  }
}
