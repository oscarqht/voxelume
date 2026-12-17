import { pigment } from './blocks.ts'
import type { Pack } from './textures.ts'

// Only visit central-directory entries for the active palette. No filesystem extraction.
export async function readPack(file: Blob, keys: string[]): Promise<Pack> {
  if (file.size > 64 * 1024 ** 2) throw Error('Choose a ZIP under 64 MB.')
  const bytes = await file.arrayBuffer()
  const view = new DataView(bytes)
  const u16 = (i: number) => view.getUint16(i, true)
  const u32 = (i: number) => view.getUint32(i, true)
  let end = bytes.byteLength - 22
  const limit = Math.max(0, end - 65535)
  while (end >= limit && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== file.size)) end--
  if (end < limit || u32(end + 4) || u16(end + 10) > 20000) throw Error('Invalid or unsupported Java pack ZIP.')
  const wanted = new Set(keys)
  if (wanted.has('grass_block_side')) wanted.add('grass_block_side_overlay')
  const pack: Pack = new Map()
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
    if (!key || !wanted.has(key) || pack.has(key) || u16(p + 8) & 1) continue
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
      const image = await createImageBitmap(new Blob([png], {type:'image/png'}))
      const tile = document.createElement('canvas')
      tile.width = tile.height = Math.min(width, 64)
      const ctx = tile.getContext('2d')!
      ctx.drawImage(image, 0, 0, width, width, 0, 0, tile.width, tile.height)
      image.close()
      if (/^(grass_block_top|grass_block_side_overlay|water_still|vine|.*_leaves)$/.test(key)) {
        const rgba = ctx.getImageData(0, 0, tile.width, tile.height)
        const data = rgba.data, color = parseInt(pigment(key), 16)
        for (let j = 0; j < data.length; j += 4) {
          if (data[j] !== data[j+1] || data[j] !== data[j+2]) continue
          for (let c = 0; c < 3; c++) data[j+c] *= ((color >> (16 - c*8)) & 255) / 190
        }
        ctx.putImageData(rgba, 0, 0)
      }
      pack.set(key, tile)
    } catch { /* Skip a broken entry without losing valid siblings. */ }
  }
  const overlay = pack.get('grass_block_side_overlay'), side = pack.get('grass_block_side')
  if (overlay && side) side.getContext('2d')!.drawImage(overlay, 0, 0, side.width, side.height)
  pack.delete('grass_block_side_overlay')
  if (!pack.size) throw Error('No compatible block PNGs for this schematic.')
  return pack
}
