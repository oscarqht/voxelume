import { pixels } from './pixels.ts'
import { CanvasTexture, NearestFilter, NearestMipmapLinearFilter, SRGBColorSpace } from 'three'

function canvas(w: number, h: number) {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  return el.getContext('2d')!
}
let seed = 72
const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
const field = Float32Array.from({ length: 65536 }, rand)
const sample = (x: number, y: number) => field[(x & 255) + ((y & 255) << 8)]
const mix = (a: number, b: number, t: number) => a + (b - a) * t
function noise(x: number, y: number) {
  const X = Math.floor(x),
    Y = Math.floor(y)
  x -= X
  y -= Y
  x *= x * (3 - 2 * x)
  y *= y * (3 - 2 * y)
  return mix(mix(sample(X, Y), sample(X + 1, Y), x), mix(sample(X, Y + 1), sample(X + 1, Y + 1), x), y)
}
function terrain(x: number, y: number) {
  let a = 0.5,
    n = 0
  for (let j = 0; j < 7; j++) {
    n += a * noise(x, y)
    x = x * 2.06 + 41
    y = y * 2.03 + 7
    a *= 0.51
  }
  return n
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
const palettes = [
  ['#6ab5e6', '#ffeaca', '#ffe7c6', '#789bb4', '#416b89', '#265368', '#dceafa'],
  ['#7779ae', '#ffbf82', '#ffddaa', '#b07d81', '#765c77', '#454567', '#fac6b9'],
  ['#101638', '#686697', '#d1e6ff', '#434776', '#303762', '#1c2547', '#827bb3'],
]
export function lightingPreview(mode: number) {
  const [top, horizon, sun, far, mid, near, mist] = palettes[mode]
  const w = 240,
    h = 150,
    ctx = canvas(w, h)
  const gradient = ctx.createLinearGradient(0, 0, 0, h * 0.69)
  gradient.addColorStop(0, top)
  gradient.addColorStop(1, horizon)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, w, h)
  const sx = w * 0.56,
    sy = h * 0.36
  const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, w * 0.47)
  glow.addColorStop(0, sun)
  glow.addColorStop(0.34, sun + '80')
  glow.addColorStop(1, sun + '00')
  ctx.globalAlpha = mode === 2 ? 0.24 : 0.89
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, w, h)
  ctx.globalAlpha = 1
  if (mode === 2)
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = 'rgba(255,255,255,.65)'
      ctx.fillRect(rand() * w, rand() * h * 0.55, 1, 1)
    }
  ctx.fillStyle = '#fffef2'
  ctx.shadowColor = sun
  ctx.shadowBlur = h * 0.06
  ctx.beginPath()
  ctx.arc(sx, sy, h * 0.087, 0, Math.PI * 2)
  ctx.fill()
  ctx.shadowBlur = 0
  // Feathered cloud banks and successively closer, mist-filled ridgelines.
  const cloud = canvas(w / 2, h / 2),
    img = cloud.createImageData(w / 2, h / 2)
  for (let y = 0; y < h * 0.35; y++)
    for (let x = 0; x < w / 2; x++) {
      const p = 4 * (x + (y * w) / 2),
        t = terrain((8 * x) / w + 12, (19 * y) / h)
      img.data[p] = 255
      img.data[p + 1] = 246
      img.data[p + 2] = mode === 1 ? 205 : 237
      img.data[p + 3] = (t - 0.46) * (mode === 2 ? 90 : 520)
    }
  cloud.putImageData(img, 0, 0)
  ctx.drawImage(cloud.canvas, 0, 0, w, h)
  for (let layer = 0; layer < 5; layer++) {
    const color = [far, far, mid, near, near][layer]
    const ridge = (x: number) =>
      h *
      (0.44 +
        0.092 * layer +
        0.06 * Math.sin((x * 8) / w + layer * 2.7) +
        0.43 * (terrain((x * 6) / w, 10 + layer * 8) - 0.5))
    ctx.beginPath()
    ctx.moveTo(0, h)
    for (let x = 0; x <= w; x++) ctx.lineTo(x, ridge(x))
    ctx.lineTo(w, h)
    ctx.closePath()
    ctx.fillStyle = color
    ctx.globalAlpha = 0.29 + 0.145 * layer
    ctx.fill()
    if (layer >= 2)
      for (let i = 0; i < w; i++) {
        const x = rand() * w,
          y = ridge(x) + h * 0.013,
          r = h * (0.005 + rand() ** 3 * 0.012 * layer)
        ctx.beginPath()
        ctx.moveTo(x, y - r)
        ctx.lineTo(x - r * 0.19, y)
        ctx.lineTo(x + r * 0.19, y)
        ctx.fill()
      }
    ctx.globalAlpha = 1
    const haze = ctx.createLinearGradient(0, h * (0.4 + layer * 0.09), 0, h * (0.73 + layer * 0.09))
    haze.addColorStop(0, mist + '00')
    haze.addColorStop(1, mist + '33')
    ctx.fillStyle = haze
    ctx.fillRect(0, 0, w, h)
  }
  return ctx.canvas
}
