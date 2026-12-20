// Shared bounded ZIP reader. Never extract files to disk.
export async function* blockImages(file: Blob, wanted?: Set<string>) {
  if (file.size > 64 * 1024 ** 2) throw Error('Choose a ZIP under 64 MB.')
  const bytes = await file.arrayBuffer()
  const view = new DataView(bytes)
  const u16 = (i: number) => view.getUint16(i, true)
  const u32 = (i: number) => view.getUint32(i, true)
  let end = bytes.byteLength - 22
  const limit = Math.max(0, end - 65535)
  while (end >= limit && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== file.size)) end--
  if (end < limit || u32(end + 4) || u16(end + 10) > 20000) throw Error('Invalid or unsupported Java pack ZIP.')
  if (wanted?.has('grass_block_side')) wanted.add('grass_block_side_overlay')
  const decoder = new TextDecoder()
  let offset = u32(end + 16), budget = 16 * 1024 ** 2, attempts = 1024
  for (let i = 0; i < u16(end + 10); i++) {
    const p = offset
    if (p + 46 > end || u32(p) !== 0x02014b50) throw Error('Damaged ZIP directory.')
    const length = u16(p + 28)
    offset += 46 + length + u16(p + 30) + u16(p + 32)
    if (offset > end || length > 512) continue
    const path = decoder.decode(new Uint8Array(bytes, p + 46, length))
    const key = path.match(/^(?:[\w .-]+\/)?assets\/minecraft\/textures\/blocks?\/([a-z0-9_]+)\.png$/)?.[1]
    if (!key || (wanted && !wanted.has(key)) || u16(p + 8) & 1) continue
    const method = u16(p + 10), compressed = u32(p + 20), size = u32(p + 24), local = u32(p + 42)
    if (method !== 0 && method !== 8 || size < 33 || size > 524288 || compressed > 524288) continue
    if ((budget -= size + compressed) < 0 || --attempts < 0) throw Error('Too many block textures. Try a smaller ZIP.')
    try {
      if (u32(local) !== 0x04034b50) continue
      const start = local + 30 + u16(local + 26) + u16(local + 28)
      if (start + compressed > u32(end + 16)) continue
      const blob = new Blob([new Uint8Array(bytes, start, compressed)])
      const png = new Uint8Array(size)
      const stream = method ? blob.stream().pipeThrough(new DecompressionStream('deflate-raw')) : blob.stream()
      const reader = stream.getReader()
      let pos = 0
      while (true) {
        const {done, value} = await reader.read()
        if (done) break
        if (pos + value.length > size) { await reader.cancel(); pos = -1; break }
        png.set(value, pos)
        pos += value.length
      }
      const header = new DataView(png.buffer), width = header.getUint32(16), height = header.getUint32(20)
      if (pos !== size || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
          header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 ||
          ![8,16,32,64,128,256].includes(width) || height % width || !height || height > 2048) continue
      yield { key, png, width }
    } catch { /* Skip a broken entry without losing valid siblings. */ }
  }
}
