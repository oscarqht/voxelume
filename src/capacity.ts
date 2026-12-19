export const viewerCells = 16_777_216
const MiB = 1024 ** 2
export function capacity(
  size: number[],
  operations: number,
  gib = (globalThis.navigator as Navigator & { deviceMemory?: number })?.deviceMemory ?? 4,
) {
  if (
    !Array.isArray(size) ||
    size.length !== 3 ||
    size.some((v) => !Number.isInteger(v) || v < 1 || v > 65535)
  )
    throw Error('Dimensions outside the Sponge 16-bit range.')
  const cells = size[0] * size[1] * size[2]
  if (cells > viewerCells)
    throw Error('Volume too large for the viewer: maximum 16,777,216 positions including air.')
  // IDs, derived states, decoding and overlapping grids. Reserve space for JS objects.
  const bytes = Math.min(384, Math.max(64, gib * 64)) * MiB
  const free = bytes - cells * 12 - operations * 512 - 16 * MiB
  let batch = 262144
  while (batch > 4096 && batch * 32 > free) batch /= 2
  if (free < batch * 32) throw Error('Insufficient working memory for the editable plan and preview grids.')
  return { batch, bytes, cells }
}
