import { CanvasTexture, SRGBColorSpace } from 'three'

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

// Shared linear albedo and relief atlas, with insets to protect mip boundaries.
export function surfaces() {
  const ctx = canvas(512, 512),
    image = ctx.createImageData(512, 512)
  for (let i = 0; i < 10; i++)
    for (let j = 0; j < 128; j++)
      for (let k = 0; k < 128; k++) {
        const x = (k - 5) / 118,
          y = (j - 5) / 118
        const t = terrain(x * 5, y * 5),
          grain = rand() - 0.5
        const seam = Math.min(x, y, 1 - x, 1 - y)
        let v = 0.62 + 0.35 * t + 0.13 * grain
        switch (i) {
          case 0:
            v += 0.27 * (noise(x * 12, y * 12) - 0.5)
            if (seam < 0.012) v *= 0.58
            break
          case 1: {
            const row = y * 4,
              col = x * 2 + Math.floor(row) * 0.5
            const edge = Math.min(Math.abs(row - Math.round(row)), Math.abs(col - Math.round(col)) * 2)
            v *=
              edge < 0.045
                ? 0.42
                : edge < 0.09
                  ? 1.21
                  : 0.78 + sample(Math.floor(col), Math.floor(row)) * 0.42
            break
          }
          case 2:
            v = 0.4 + 0.65 * terrain(x * 21 + noise(x * 3, y * 2), y * 1.7) + grain * 0.16
            break
          case 3:
            v = 0.6 + 0.43 * terrain(x * 1.4, y * 27 + noise(x * 4, y * 4))
            if (Math.abs(y * 4 - Math.round(y * 4)) < 0.044) v *= 0.42
            break
          case 4:
            v = 0.36 + noise(Math.floor(x * 22) * 0.8, Math.floor(y * 22) * 0.8) * 0.81 + grain * 0.2
            break
          case 5:
            v = 0.48 + 0.64 * noise(x * 24, y * 24) + grain * 0.34
            break
          case 6:
            v = seam < 0.04 ? 0.33 : 0.88 + 0.12 * Math.sin((x + y) * 16)
            break
          case 7:
            v = seam < 0.067 ? 0.042 : seam < 0.09 ? 0.27 : 0.86 + 0.13 * t
            break
          case 8:
            v = 0.45 + t * 0.33 + noise(x * 3, y * 16) * 0.35
            break
          case 9:
            v = 0.94 + grain * 0.045
            break
        }
        const p = 4 * ((i % 4) * 128 + k + (Math.floor(i / 4) * 128 + j) * 512)
        image.data[p] = image.data[p + 1] = image.data[p + 2] = v * 255
        image.data[p + 3] = 255
      }
  ctx.putImageData(image, 0, 0)
  const map = new CanvasTexture(ctx.canvas)
  map.anisotropy = 4
  return map
}
const palettes = [
  ['#6ab5e6', '#ffeaca', '#ffe7c6', '#789bb4', '#416b89', '#265368', '#dceafa'],
  ['#7779ae', '#ffbf82', '#ffddaa', '#b07d81', '#765c77', '#454567', '#fac6b9'],
  ['#101638', '#686697', '#d1e6ff', '#434776', '#303762', '#1c2547', '#827bb3'],
]
export function landscape(mode: number, mini = false) {
  const [top, horizon, sun, far, mid, near, mist] = palettes[mode]
  const w = mini ? 240 : 1728,
    h = mini ? 150 : 1080,
    ctx = canvas(w, h)
  const gradient = ctx.createLinearGradient(0, 0, 0, h * 0.69)
  gradient.addColorStop(0, top)
  gradient.addColorStop(1, horizon)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, w, h)
  const sx = w * (mini ? 0.56 : 0.079),
    sy = h * (mini ? 0.36 : 0.24)
  const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, w * 0.47)
  glow.addColorStop(0, sun)
  glow.addColorStop(0.34, sun + '80')
  glow.addColorStop(1, sun + '00')
  ctx.globalAlpha = mode === 2 ? 0.24 : 0.89
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, w, h)
  ctx.globalAlpha = 1
  if (mode === 2)
    for (let i = 0; i < (mini ? 90 : 1200); i++) {
      ctx.fillStyle = 'rgba(255,255,255,.65)'
      ctx.fillRect(rand() * w, rand() * h * 0.55, 1, 1)
    }
  ctx.fillStyle = '#fffef2'
  ctx.shadowColor = sun
  ctx.shadowBlur = h * 0.06
  ctx.beginPath()
  ctx.arc(sx, sy, h * (mini ? 0.087 : 0.031), 0, Math.PI * 2)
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
      ((mini ? 0.44 : 0.53) +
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
    haze.addColorStop(1, mist + (mini ? '33' : 'ac'))
    ctx.fillStyle = haze
    ctx.fillRect(0, 0, w, h)
  }
  if (!mini) {
    const soft = canvas(w, h)
    soft.filter = 'blur(3px)'
    soft.drawImage(ctx.canvas, -6, -6, w + 12, h + 12)
    return soft.canvas
  }
  return ctx.canvas
}
export function sky(mode: number) {
  const tex = new CanvasTexture(landscape(mode))
  tex.colorSpace = SRGBColorSpace
  return tex
}
