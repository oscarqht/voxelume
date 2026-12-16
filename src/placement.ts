import { Vector3 } from 'three'
import type { Schematic } from './schematic.ts'

export const facings = [
  { name: 'North', axis: '−Z', x: 0, z: -1 },
  { name: 'East', axis: '+X', x: 1, z: 0 },
  { name: 'South', axis: '+Z', x: 0, z: 1 },
  { name: 'West', axis: '−X', x: -1, z: 0 },
]

export function placementGuide(schematic: Schematic) {
  const { width, height, length, pasteOffset, defaultOffset, ids } = schematic
  const dimensions = [width, height, length]
  // Mesh vertices are relative to the center of the file, including air.
  // Measure outer faces, but report inclusive block coordinates to the user.
  const half = new Vector3(width, height, length).multiplyScalar(0.5)
  const corners = Array.from({ length: 8 }, (_, i) =>
    new Vector3(i & 1 ? width : 0, i & 2 ? height : 0, i & 4 ? length : 0).sub(half),
  )
  const ranges = pasteOffset?.map((start, i) => [start, start + dimensions[i] - 1])
  let feet: Vector3 | undefined
  let warning = ''
  if (pasteOffset) {
    const [x, y, z] = pasteOffset.map((n) => -n)
    feet = new Vector3(x + 0.5, y, z + 0.5).sub(half)
    if (defaultOffset) warning = 'No saved offset. WorldEdit uses the minimum corner.'
    if (
      x >= 0 && x < width && z >= 0 && z < length &&
      [y, y + 1].some((j) => j >= 0 && j < height && ids[(j * length + z) * width + x])
    )
      warning += ' Paste overlaps the player.'
  } else warning = 'Invalid paste offset. Player position unavailable.'
  return { dimensions, corners, ranges, feet, warning: warning.trim() }
}

export type PlacementGuide = ReturnType<typeof placementGuide>

export function relativeBounds(ranges: PlacementGuide['ranges'], heading: number) {
  if (!ranges) return ''
  function describe([min, max]: number[], negative: string, positive: string) {
    if (min === max && min === 0) return ''
    if (min < 0 && max > 0) return `${-min} ${negative} to ${max} ${positive}`
    const [near, far] = max <= 0 ? [-max, -min] : [min, max]
    return `${near === far ? far : `${near}–${far}`} ${max <= 0 ? negative : positive}`
  }
  // One clockwise quarter-turn from forward gives the player's right.
  const along = (index: number) => {
    const { x, z } = facings[index]
    const [min, max] = ranges[x ? 0 : 2]
    return x + z > 0 ? [min, max] : [-max, -min]
  }
  return [
    describe(along(heading), 'behind', 'ahead'),
    describe(along((heading + 1) % 4), 'left', 'right'),
  ]
    .filter(Boolean)
    .join(' · ')
}
