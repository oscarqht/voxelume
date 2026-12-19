// Java LEFT connects clockwise from facing. RIGHT supplies slots 0–26.
export function chest(state: string) {
  const facing = state.match(/facing=(\w+)/)?.[1] ?? 'north'
  const type = state.match(/type=(\w+)/)?.[1]
  const sign = type === 'right' ? -1 : 1
  const dx = facing === 'north' ? sign : facing === 'south' ? -sign : 0
  const dz = facing === 'east' ? sign : facing === 'west' ? -sign : 0
  return { kind: state.split('[')[0], facing, type, dx, dz }
}

export function neighbor(i: number, w: number, d: number, dx: number, dz: number) {
  const x = i % w + dx, z = Math.floor(i / w) % d + dz
  return x < 0 || x >= w || z < 0 || z >= d ? -1 : i + dx + dz * w
}

export function pairChests(data: Uint16Array, palette: Map<string, number>, w: number, d: number) {
  const states = [...palette.keys()]
  const info = states.map(s => /^(trapped_)?chest(\[|$)/.test(s) ? chest(s) : undefined)
  if (!info.some(Boolean)) return
  function assign(i: number, side: string) {
    const state = states[data[i]]
    const fields = state.split('[')[1]?.slice(0, -1).split(',') ?? []
    const key = `${state.split('[')[0]}[${[...fields, 'type=' + side].sort().join(',')}]`
    if (!palette.has(key)) {
      if (palette.size >= 65535) throw Error('Too many block states for double chests.')
      palette.set(key, palette.size)
    }
    data[i] = palette.get(key)!
  }
  for (let i = 0; i < data.length; i++) {
    const a = info[data[i]]
    if (!a || a.type === 'single') continue
    const j = neighbor(i, w, d, a.dx, a.dz)
    const b = info[data[j]]
    if (a.type) {
      if (b?.kind !== a.kind || b.facing !== a.facing || b.type !== (a.type === 'left' ? 'right' : 'left'))
        throw Error('Double chest needs matching left and right halves.')
    } else if (b?.kind === a.kind && !b.type && b.facing === a.facing) {
      assign(i, 'left')
      assign(j, 'right')
    }
  }
}
