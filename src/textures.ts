import { pixels } from './pixels.ts'
import { CanvasTexture, NearestFilter, NearestMipmapLinearFilter, SRGBColorSpace } from 'three'

function canvas(w: number, h: number) {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  return el.getContext('2d')!
}
export type Pack = Map<string, HTMLCanvasElement>

export function surfaces(tiles: string[], pack: Pack) {
  const columns = Math.ceil(Math.sqrt(tiles.length))
  const size = Math.min(columns > 32 ? 16 : columns > 16 ? 32 : 64,
    tiles.reduce((n, key) => Math.max(n, pack.get(key)?.width ?? 16), 16))
  const atlas = canvas(columns * size * 2, columns * size * 2)
  atlas.imageSmoothingEnabled = false
  const fallback = canvas(16, 16)
  tiles.forEach((key, i) => {
    const override = pack.get(key)
    if (!override) fallback.putImageData(new ImageData(pixels(key), 16), 0, 0)
    const image = override ?? fallback.canvas
    const left = (i % columns) * size * 2, top = Math.floor(i / columns) * size * 2
    // Extrude all four borders and corners into a half-tile gutter.
    const src = [0, 0, image.width - 1], dst = [0, size / 2, size * 1.5]
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++)
      atlas.drawImage(image, src[x], src[y], x === 1 ? image.width : 1, y === 1 ? image.height : 1,
        left + dst[x], top + dst[y], x === 1 ? size : size / 2, y === 1 ? size : size / 2)
  })
  const map = new CanvasTexture(atlas.canvas)
  map.colorSpace = SRGBColorSpace
  map.magFilter = NearestFilter
  map.minFilter = NearestMipmapLinearFilter
  map.generateMipmaps = false
  // Stop before a mip texel can span two unrelated tiles.
  const levels = [atlas.canvas]
  for (let width = atlas.canvas.width / 2; width >= columns * 4; width /= 2) {
    const level = canvas(width, width)
    level.drawImage(levels[levels.length - 1], 0, 0, width, width)
    levels.push(level.canvas)
  }
  map.mipmaps = levels
  return map
}
