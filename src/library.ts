// getRandomValues also works over HTTP on a local network.
export function key() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(
    bytes,
    (n, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0'),
  ).join('')
}
import type { Plan, Turn } from './generation.ts'
interface Item {
  id: string
  rev: number
  name: string
}
interface Card extends Item {
  cover?: string | null
  project: string | null
  active: string | null
  total: number
  dimensions: string
  imported: number
}
export interface Model extends Card {
  version: string | null
  plan: Plan | null
  turns: Turn[]
  versions: { id: string; created: number; dimensions: string }[]
}
const api = '/api/models'
const part = (id: string, type: string) => `${api}?id=${encodeURIComponent(id)}&part=${type}`
async function request(query = '', body?: unknown) {
  const response = await fetch(
    api + query,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' },
  )
  const data = await response.json()
  if (!response.ok) throw Error(data.error)
  return data
}
export const store = (body: unknown) => request('', body)
export async function loadModel(id: string, version = '', signal?: AbortSignal) {
  const response = await fetch(`${api}?id=${encodeURIComponent(id)}&version=${encodeURIComponent(version)}`, { signal, cache: 'no-store' })
  const model: Model = await response.json()
  if (!response.ok) throw Error('Could not load the Model.')
  let file: File | undefined
  if (model.version) {
    const result = await fetch(part(model.version, 'file'), { signal })
    if (!result.ok) throw Error('Could not load schematic')
    file = new File([await result.blob()], model.name + '.schem')
  }
  return { model, file }
}
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') {
  const element = document.createElement(tag)
  element.textContent = text
  element.className = cls
  return element
}
function button(text: string, fn: () => unknown, cls = '') {
  const b = node('button', text, cls)
  b.type = 'button'
  b.onclick = async () => {
    b.disabled = true
    try {
      await fn()
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Operation failed')
    } finally {
      b.disabled = false
    }
  }
  return b
}
function modal(title: string) {
  const d = node('dialog', '', 'model-dialog'),
    head = node('div', '', 'ml-row')
  head.append(
    node('strong', title),
    button('Close', () => d.close()),
  )
  d.append(head)
  document.body.append(d)
  d.onclose = () => d.remove()
  d.showModal()
  return d
}
export function confirmAction(title: string, description: string, label: string) {
  return new Promise<boolean>((resolve) => {
    const d = modal(title)
    d.append(
      node('p', description),
      button(label, () => d.close('yes'), 'primary'),
    )
    d.addEventListener('close', () => resolve(d.returnValue === 'yes'))
  })
}
const go = (id: string, version = '') =>
  location.assign(`?model=${id}${version ? '&version=' + version : ''}`)
const home = () => location.assign(location.pathname)
function image(id: string, card?: Card) {
  const img = node('img')
  if (card?.cover) {
    img.onerror = () => {
      img.onerror = null
      img.src = part(id, 'image')
    }
    img.src = part(card.id, 'cover') + '&token=' + encodeURIComponent(card.cover)
  } else img.src = part(id, 'image')
  img.draggable = false
  img.alt = ''
  img.loading = 'lazy'
  return img
}
function download(id: string) {
  const a = node('a', 'Download .schem')
  a.href = part(id, 'file')
  a.download = ''
  return a
}
const privacy =
  'Everyone with server access can view, edit and delete Models, conversations and media. Versions and references stay on disk until deleted. Render settings and full texture ZIPs are shared across versions. Videos and ZIPs use server storage.'
export function bindLibrary(
  toggle: HTMLButtonElement,
  thumbnail: (file: File) => Promise<string>,
  restore: (m: Model, file?: File) => Promise<void>,
) {
  const query = new URLSearchParams(location.search),
    selected = query.get('model')
  let projects: Item[] = [],
    models: Card[] = [],
    folder: string | null | undefined
  const load = async () => {
    ;({ projects, models } = await request())
  }
  const root = node('div', '', 'models-home'),
    content = node('div', '', 'ml-content'),
    results = node('div')
  const search = node('input')
  search.placeholder = 'Search Models and Projects'
  search.type = 'search'
  search.oninput = render
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.name ?? 'Unorganized'
  function edit(action: string, title: string, item?: Item, version?: string, file?: File) {
    const d = modal(title),
      input = node('input'),
      select = node('select')
    input.placeholder = 'Name'
    input.maxLength = 80
    input.value =
      file?.name.replace(/\.schem$/i, '') ?? (item ? item.name + (action === 'duplicate' ? ' copy' : '') : '')
    select.add(new Option('Unorganized', ''))
    for (const p of projects) select.add(new Option(p.name, p.id))
    select.value = (item as Card)?.project ?? folder ?? ''
    if (action !== 'move') d.append(input)
    if (['create', 'import', 'move'].includes(action)) d.append(select)
    if (file)
      d.append(
        node(
          'p',
          'Submitting or retrying an AI request shares the derived plan and request context with the configured provider. The original .schem stays on this server. Unsupported data opens in view-only mode.',
        ),
      )
    d.append(node('p', privacy))
    const submit = button(
      action === 'move'
        ? 'Move here'
        : action === 'create'
          ? 'Start with AI'
          : action === 'import'
            ? 'Import Model'
            : 'Save',
      async () => {
        const id = item?.id ?? key(),
          name = input.value.trim()
        if (!name && action !== 'move') {
          input.focus()
          return
        }
        const payload = file
          ? {
              image: await thumbnail(file),
              file: await new Promise<string>((resolve, reject) => {
                const reader = new FileReader()
                reader.onload = () => resolve(String(reader.result).split(',')[1])
                reader.onerror = reject
                reader.readAsDataURL(file)
              }),
              version: key(),
            }
          : {}
        const result = await store({
          action,
          id,
          name,
          rev: item?.rev,
          version,
          project: select.value || null,
          ...payload,
        })
        d.close()
        if (action === 'create') location.assign(`?model=${encodeURIComponent(result.id)}&startWithAI=1`)
        else if (['import', 'duplicate'].includes(action)) go(result.id)
        else await refresh()
      },
      'primary',
    )
    d.append(submit)
    input.onkeydown = (e) => {
      if (e.key === 'Enter') submit.click()
    }
    input.select()
  }
  const create = async () => {
    await load()
    edit('create', 'New Model')
  }
  toggle.hidden = false
  toggle.title = 'Library'
  toggle.onclick = home
  document.getElementById('restart')!.onclick = () => create().catch(e => alert(e.message))
  function manage(item: Item, project = false) {
    const d = modal(item.name),
      m = item as Card
    d.append(
      button('Rename', () => {
        d.close()
        edit(project ? 'renameProject' : 'rename', 'Rename', item)
      }),
    )
    if (!project) {
      d.append(
        button('Move to Project', () => {
          d.close()
          edit('move', 'Move to Project', m)
        }),
      )
      if (m.active)
        d.append(
          button('Duplicate', () => edit('duplicate', 'Duplicate Model', m, m.active!)),
          download(m.active),
        )
    }
    d.append(
      button(
        project ? 'Delete Project' : 'Delete Model',
        async () => {
          if (
            !(await confirmAction(
              `Delete ${item.name}?`,
              project
                ? 'Models return to Unorganized with all versions and conversations intact.'
                : 'This permanently deletes this shared Model, all versions, messages and media for everyone.',
              project ? 'Delete Project' : 'Delete Model',
            ))
          )
            return
          await store({
            action: project ? 'deleteProject' : 'delete',
            id: item.id,
            rev: item.rev,
            confirm: true,
          })
          d.close()
          await refresh()
        },
        'danger',
      ),
    )
  }
  function render() {
    results.replaceChildren()
    const term = search.value.trim().toLowerCase(),
      matches = (name: string) => name.toLowerCase().includes(term)
    const grid = node('div', '', 'ml-grid'),
      folders = node('div', '', 'ml-grid')
    const chosen = new Set<Card>()
    const cards = new Map<Card, HTMLButtonElement>()
    const hint = node('div', '', 'ml-hint')
    hint.setAttribute('role', 'status')
    let anchor = -1
    let dragging: Card[] = []
    let target: HTMLElement | undefined
    function updateSelection() {
      for (const [model, open] of cards) open.setAttribute('aria-pressed', String(chosen.has(model)))
      hint.textContent = chosen.size
        ? `${chosen.size} selected · Drag to a Project · Esc to clear`
        : '⌘/Ctrl-click to select · Shift-click for a range · Drag to a Project'
    }
    root.onkeydown = (e) => {
      if (e.key === 'Escape' && chosen.size) {
        chosen.clear()
        anchor = -1
        updateSelection()
      }
    }
    function endDrag() {
      dragging = []
      target?.classList.remove('ml-target')
      target = undefined
      folders.classList.remove('ml-dragging')
    }
    async function drop(project: string | null) {
      const items = dragging.map(({ id, rev }) => ({ id, rev }))
      endDrag()
      results.inert = true
      try {
        await store({ action: 'moveMany', items, project })
      } catch (error) {
        alert(error instanceof Error ? error.message : 'Could not move Models.')
      } finally {
        results.inert = false
        await refresh().catch((error) => alert(error.message))
      }
    }
    if (folder === undefined) results.append(node('h2', 'Projects'))
    results.append(folders)
    folders.classList.add('ml-folders')
    for (const p of [{ id: '', name: 'Unorganized', rev: 0 }, ...projects]) {
      const box = node('div', '', 'ml-folder'),
        open = button(p.name, () => {
          folder = p.id || null
          search.value = ''
          render()
        })
      open.append(node('small', String(models.filter((m) => m.project === (p.id || null)).length)))
      box.classList.toggle('ml-extra', folder !== undefined || !matches(p.name))
      box.ondragover = (e) => {
        if (!dragging.length || !e.dataTransfer) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        target?.classList.remove('ml-target')
        target = box
        box.classList.add('ml-target')
      }
      box.ondragleave = (e) => {
        if (!box.contains(e.relatedTarget as Node | null)) box.classList.remove('ml-target')
      }
      box.ondrop = (e) => {
        if (!dragging.length) return
        e.preventDefault()
        e.stopPropagation()
        void drop(p.id || null)
      }
      box.append(open)
      if (p.id) box.append(button('•••', () => manage(p, true)))
      folders.append(box)
    }
    if (folder !== undefined)
      results.append(
        button('← All Projects', () => {
          folder = undefined
          render()
        }),
      )
    results.append(
      node('h2', folder === undefined ? (term ? 'Search results' : 'Recent Models') : projectName(folder)),
      hint,
      grid,
    )
    const visible = models.filter(
      (m) =>
        (folder === undefined || m.project === folder) &&
        (matches(m.name) || matches(projectName(m.project))),
    )
    for (const [index, m] of visible.entries()) {
      const card = node('div', '', 'ml-card'),
        open = button('', () => go(m.id)),
        row = node('div', '', 'ml-row')
      cards.set(m, open)
      card.addEventListener('click', (e) => {
        if (!(e.metaKey || e.ctrlKey || e.shiftKey) || row.querySelector('button')?.contains(e.target as Node)) return
        e.preventDefault()
        e.stopPropagation()
        if (e.shiftKey) {
          if (anchor < 0) anchor = index
          if (!e.metaKey && !e.ctrlKey) chosen.clear()
          for (const item of visible.slice(Math.min(anchor, index), Math.max(anchor, index) + 1)) chosen.add(item)
        } else {
          if (!chosen.delete(m)) chosen.add(m)
          anchor = chosen.size ? index : -1
        }
        updateSelection()
      }, true)
      card.draggable = true
      card.ondragstart = (e) => {
        if (!e.dataTransfer) return
        dragging = chosen.has(m) ? [...chosen] : [m]
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('application/x-voxelume-models', String(dragging.length))
        folders.classList.add('ml-dragging')
      }
      card.ondragend = endDrag
      open.append(m.active ? image(m.active, m) : node('span', '✧  Start building'), node('strong', m.name))
      row.append(
        node('small', `${projectName(m.project)} · ${m.total} version${m.total === 1 ? '' : 's'}`),
        button('•••', () => manage(m)),
      )
      card.append(open, row)
      grid.append(card)
    }
    updateSelection()
    hint.hidden = !visible.length
    if (!grid.childElementCount)
      results.append(
        node(
          'p',
          term
            ? 'No matching Models. Try another name.'
            : 'No Models yet. Start with AI or import a .schem file.',
          'ml-empty',
        ),
      )
  }
  async function refresh() {
    await load()
    render()
  }
  function versions(m: Model) {
    const d = modal('Version history')
    m.versions.forEach((v, i) => {
      const row = node('div', '', 'ml-version'),
        n = m.versions.length - i
      row.append(
        image(v.id),
        node('strong', `v${n}${v.id === m.active ? ' · Active' : ''}`),
        node('small', new Date(v.created).toLocaleString()),
        button('Preview', () => go(m.id, v.id)),
      )
      if (v.id !== m.active)
        row.append(
          button('Restore', async () => {
            if (
              await confirmAction(
                `Restore v${n}?`,
                'This becomes the active build. Newer versions and the conversation are kept.',
                'Restore version',
              )
            ) {
              await store({ action: 'restore', id: m.id, rev: m.rev, version: v.id })
              go(m.id)
            }
          }),
        )
      row.append(
        button('Duplicate', () => edit('duplicate', 'Duplicate version', m, v.id)),
        download(v.id),
      )
      d.append(row)
    })
  }
  const bar = node('div', '', 'ml-tools')
  document.getElementById('history')!.before(bar)
  async function editor(id: string) {
    const { model: m, file } = await loadModel(id, query.get('version') || '')
    await restore(m, file)
    bar.append(
      button(m.name + ' ▾', async () => {
        await load()
        const d = modal('Switch Model')
        d.append(button('+ New Model', create))
        for (const card of models) d.append(button(card.name, () => go(card.id)))
      }),
      button('Versions', async () => versions(await request('?id=' + id))),
      button('Clear conversation', async () => {
        if (
          await confirmAction(
            'Clear conversation?',
            `Remove all messages and reference media for ${m.name} for everyone? Versions and Project membership are kept.`,
            'Clear conversation',
          )
        ) {
          await store({ action: 'clear', id, rev: m.rev, confirm: true })
          go(id)
        }
      }),
    )
    if (m.version !== m.active) bar.prepend(button('Preview · Back to active', () => go(id), 'primary'))
    bar.append(node('small', 'Shared with everyone on this server.'))
  }
  function dashboard() {
    const file = node('input')
    file.type = 'file'
    file.accept = '.schem'
    file.hidden = true
    file.onchange = () => {
      const f = file.files?.[0]
      if (f) edit('import', 'Import schematic', undefined, undefined, f)
      file.value = ''
    }
    const actions = node('div', '', 'ml-row')
    actions.append(
      search,
      button('+ Project', () => edit('project', 'New Project')),
      button('Import .schem', () => file.click()),
      button('+ New Model', create, 'primary'),
    )
    content.append(node('h1', '◈ Voxelume / Shared library'), actions, file, results, node('p', privacy, 'ml-privacy'))
    root.append(content)
    for (const child of document.body.children) if (child instanceof HTMLElement) child.inert = true
    document.body.append(root)
    refresh().catch((e) => results.append(node('p', e.message), button('Retry', refresh)))
  }
  if (selected)
    editor(selected).catch((e) => {
      alert(e.message)
      home()
    })
  else if (!query.has('viewer')) dashboard()
  else {
    document.getElementById('ai-toggle')!.onclick = () => create().catch(e => alert(e.message))
    return
  }
  return (file: File) => {
    if (toggle.disabled) return
    load().then(() => edit('import', 'Import schematic', undefined, undefined, file)).catch(e => alert(e.message))
  }
}
