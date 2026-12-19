import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { heights, type Creature } from './creatures.ts'

// Original miniature designs. Local +Z is south. Merge colored cuboids once per species.
export function miniature(t: Creature['type']) {
  const parts: T.BoxGeometry[] = []
  const ink = 0x272438,
    cream = 0xffefd2,
    honey = 0xffb139,
    sides = [-1, 1]
  function box(color: number, x: number, y: number, z: number, w: number, h: number, d: number) {
    const part = new T.BoxGeometry(w, h, d).translate(x, y, z)
    const colors = new Float32Array(part.attributes.position.count * 3),
      rgb = new T.Color(color)
    for (let i = 0; i < colors.length; i += 3) rgb.toArray(colors, i)
    part.setAttribute('color', new T.BufferAttribute(colors, 3))
    parts.push(part)
  }
  function eyes(y: number, z: number, spacing: number, color = ink) {
    for (const s of sides) box(color, s * spacing, y, z, 1.2, 1.6, 0.6)
  }
  if (t === 'cow' || t === 'sheep' || t === 'pig') {
    const wool = t === 'sheep',
      dairy = t === 'cow',
      coat = wool ? cream : dairy ? 0x794534 : 0xf99086
    for (const s of sides) {
      for (const end of sides) {
        box(coat, s * 3, 3.5, end * 5, 3, 5, 3)
        box(ink, s * 3, 0.8, end * 5, 3.1, 1.6, 3.1)
      }
      box(coat, s * 4, 13, 7, 3, 2, 2)
      if (dairy) box(cream, s * 3, 15, 6, 1.6, 4, 2)
    }
    box(coat, 0, 8, 0, wool ? 13 : 10, wool ? 10 : 8, 15)
    box(wool ? 0xb98160 : coat, 0, 11, 7, 8, 7, 7)
    box(dairy ? 0xffccae : 0xde706e, 0, 9.5, 11, 5, 3, 2)
    eyes(12, 10.6, 2.4)
    for (const s of sides) box(ink, s, 9.5, 12, 0.7, 1, 0.3)
    // Extend the fleece past both sides of the head to avoid coplanar faces.
    if (wool) for (let i = -1; i < 2; i++) box(0xfffaf0, i * 3, 14, 7, 3.2, 3 - Math.abs(i), 7.6)
    if (dairy) for (const s of sides) box(cream, s * 3, 10, s * 3, 4.4, 4.3, 5)
    if (t === 'pig') box(0xd76878, 0, 9, -8, 2, 2, 2)
  } else if (t === 'chicken') {
    for (const s of sides) {
      box(honey, s * 1.6, 2, 0, 1, 4, 1)
      box(cream, s * 3.4, 5, -1, 2, 4, 6.5)
    }
    box(0xf9e3ae, 0, 5, 0, 6, 5, 8)
    box(cream, 0, 9, 3, 5, 5, 5)
    box(0xc93a30, 0, 12, 3, 1.5, 2, 4)
    box(honey, 0, 8.5, 6, 3, 1.5, 2)
    eyes(10, 5.6, 1.4)
  } else if (t === 'spider') {
    box(0x452956, 0, 6, -3, 10, 8, 10)
    box(ink, 0, 5, 4, 9, 5.5, 6)
    for (const s of sides)
      for (let i = 0; i < 4; i++) {
        box(0x724870, s * 6.5, 5, i * 4 - 6, 7, 2, 1.6)
        box(ink, s * 11, 3, i * 4 - 6, 2, 6, 2)
      }
    eyes(6, 7, 2, 0xff6954)
    eyes(4, 7, 3.4, honey)
  } else if (t === 'creeper') {
    for (const s of sides) for (const e of sides) box(0x286c57, s * 3, 2, e * 3, 4, 4, 5)
    box(0x67af55, 0, 10, 0, 7, 14, 7)
    box(0x97ce61, 0, 19, 0, 10, 9, 9)
    box(0x25594a, 0, 19, 4.6, 8, 3, 1)
    eyes(19, 5.2, 2, honey)
    for (const s of sides) box(0x397951, s * 2, 24, s, 2, 3, 3)
  } else {
    const bone = t === 'skeleton',
      tall = t === 'enderman',
      guard = t === 'warden',
      iron = t === 'iron_golem',
      robe = t === 'villager'
    const skin = bone
      ? cream
      : tall
        ? 0x302549
        : guard
          ? 0x174053
          : iron
            ? 0xd3cabc
            : robe
              ? 0xc7835b
              : 0x85ab65
    const shirt = robe ? 0x984927 : t === 'zombie' ? 0x328a91 : skin
    const width = guard || iron ? 16 : bone || tall ? 6 : 9,
      leg = tall ? 20 : 11,
      arm = guard || iron ? 5 : bone || tall ? 2 : 3
    for (const s of sides) {
      box(t === 'zombie' ? 0x44417b : skin, s * width * 0.26, leg / 2, 0, arm, leg, arm)
      const reach = t === 'zombie'
      box(
        skin,
        (s * (width + arm)) / 2,
        leg + (reach ? 8 : 2),
        reach ? 5 : 0,
        arm,
        reach ? 3 : tall ? 20 : 14,
        reach ? 13 : arm,
      )
      if (guard) {
        box(0x42d5c7, s * 6, leg + 16.75, 0, 5, 2, 2)
        box(0x55e6c8, s * 8, leg + 19, 0, 2, 5, 2.5)
      }
    }
    box(shirt, 0, leg + 5, 0, bone ? 2 : width, 11, guard || iron ? 8 : 5)
    box(skin, 0, leg + 14, 0, width === 9 ? 9.5 : 9, 8, 8)
    eyes(leg + 14, 4.1, 2.3, tall ? 0xe89aff : guard ? 0x64fff3 : ink)
    if (robe || iron) box(robe ? 0x994a35 : 0x938b78, 0, leg + 12, 5, 2, 3.5, 3)
    if (robe) {
      box(0x743526, 0, 9, 0, 11, 9, 7)
      box(honey, 0, leg + 18, 0, 12, 2, 11)
      box(skin, 0, leg + 4, 4, 11, 3, 3)
    }
    if (bone || guard)
      for (let i = 0; i < 3; i++)
        box(bone ? cream : 0x4ac9bc, 0, leg + 3 + i * 3, guard ? 4 : 1, width + 2 - i + (guard ? 0.5 : 0), 1.5, 2)
    if (iron) for (let i = 0; i < 4; i++) box(0x649553, 5 - i, leg + 10 - i * 2, 4, 2, 3, 1)
    if (tall) box(0x865fa9, 0, leg + 9, 0, 9, 2, 7)
  }
  const geometry = mergeGeometries(parts)
  parts.forEach((p) => p.dispose())
  geometry.computeBoundingBox()
  const scale = heights[t] / geometry.boundingBox!.max.y
  return geometry.scale(scale, scale, scale)
}
