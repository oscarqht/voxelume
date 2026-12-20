import { pigment } from './blocks.ts'
import type { Pack } from './textures.ts'

import { blockImages } from './block-images.ts'

export async function readPack(file: Blob, keys: string[]): Promise<Pack> {
  const wanted = new Set(keys)
  const pack: Pack = new Map()
  for await (const { key, png, width } of blockImages(file, wanted)) {
    try {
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
      wanted.delete(key)
    } catch { /* Skip a broken entry without losing valid siblings. */ }
  }
  const overlay = pack.get('grass_block_side_overlay'), side = pack.get('grass_block_side')
  if (overlay && side) side.getContext('2d')!.drawImage(overlay, 0, 0, side.width, side.height)
  pack.delete('grass_block_side_overlay')
  if (!pack.size) throw Error('No compatible block PNGs for this schematic.')
  return pack
}
