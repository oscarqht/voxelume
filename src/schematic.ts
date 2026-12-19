import type { Settings } from './entities.ts'
import { viewerCells } from './capacity.ts'
import { readCreatures, entityTag, type Creature } from './creatures.ts'
import { write, type CompoundTag } from 'nbtify'
import { readInventories, type Inventory } from './inventories.ts'
import { Int32, read } from 'nbtify'

export interface Schematic {
  planData?: { records: CompoundTag[]; actors: CompoundTag[]; metadata?: CompoundTag; dataVersion?: Int32; settings: Settings[] }
  creatures?: Creature[]
  width: number
  height: number
  length: number
  count: number
  // Minimum selection block relative to the default WorldEdit paste position.
  pasteOffset: [number, number, number] | null
  defaultOffset: boolean
  palette: string[]
  ids: Uint16Array
  inscriptions?: Map<number,string>
  inventories?: Map<number, Inventory>
}

export const fileLimit = 32 * 1024 * 1024
async function unpack(file: Blob) {
  if (file.size > fileLimit) throw Error('Choose a .schem file smaller than 32 MB.')
  const [header] = new Uint8Array(await file.slice(0, 1).arrayBuffer())
  if (header === 10) return file.arrayBuffer()
  const reader = file
    .stream()
    .pipeThrough(new DecompressionStream(header === 31 ? 'gzip' : 'deflate'))
    .getReader()
  const parts: BlobPart[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > fileLimit * 3) {
      await reader.cancel()
      throw Error('This schematic exceeds the 96 MB decompressed limit.')
    }
    parts.push(value as Uint8Array<ArrayBuffer>)
  }
  return new Blob(parts).arrayBuffer()
}

type Tags = Record<string, unknown>
// WorldEdit reads v2 via its v1 reader. In those formats Offset is the old
// world minimum, NOT a paste delta. In v3 the absolute Origin cancels out.
function placement(s: Tags, version: number): Pick<Schematic, 'pasteOffset' | 'defaultOffset'> {
  const metadata = s.Metadata as Tags | undefined
  const legacy = ['WEOffsetX', 'WEOffsetY', 'WEOffsetZ'].map((key) => metadata?.[key])
  if (version === 3 ? s.Offset === undefined : legacy.every((v) => v === undefined))
    return { pasteOffset: [0, 0, 0], defaultOffset: true }

  const values = version === 3
    ? s.Offset instanceof Int32Array && s.Offset
    : legacy.every((v) => v instanceof Int32) && legacy.map(Number)
  if (!values || values.length !== 3)
    return { pasteOffset: null, defaultOffset: false }
  return { pasteOffset: [values[0], values[1], values[2]], defaultOffset: false }
}

export async function decode(file: Blob, forPlan = false): Promise<Schematic> {
  const bytes = await unpack(file)
  const { data } = await read(bytes, {
    rootName: true,
    endian: 'big',
    compression: null,
    bedrockLevel: false,
  })
  const root = data as Tags
  const s = (root.Schematic ?? root) as Tags
  const version = Number(s.Version)
  if (![1, 2, 3].includes(version)) throw Error('Use a Sponge v1, v2 or v3 .schem file.')
  const [width, height, length] = [s.Width, s.Height, s.Length].map((n) => Number(n) & 65535)
  const volume = width * height * length
  if (!volume || volume > viewerCells)
    throw Error('Dimensions must cover 1 to 16,777,216 block positions.')
  const blocks = (version === 3 ? s.Blocks : s) as Tags
  const raw = blocks?.Data ?? blocks?.BlockData
  if (!(raw instanceof Int8Array || raw instanceof Uint8Array) || !blocks.Palette)
    throw Error('Missing block data or palette.')
  // Compact sparse palette IDs, reserving zero for all non-rendering states.
  const index = new Map<number, number>()
  const palette = ['air']
  for (const [state, value] of Object.entries(blocks.Palette)) {
    const key = Number(value)
    if (!Number.isInteger(key) || key < 0 || index.has(key) || palette.length >= 65536)
      throw Error('Invalid or oversized block palette.')
    const name = state.replace(/^minecraft:/, '')
    index.set(
      key,
      /^(air|cave_air|void_air|structure_void|light)(\[|$)/.test(name)
        ? 0
        : palette.push(name) - 1,
    )
  }
  const ids = new Uint16Array(volume)
  const visible = palette.map(name => !/^barrier(\[|$)/.test(name))
  let count = 0,
    pos = 0
  for (let i = 0; i < volume; i++) {
    let id = 0,
      shift = 0,
      byte
    do {
      if (pos >= raw.length || shift > 28) throw Error('Truncated or invalid block data.')
      byte = raw[pos++] & 255
      id += (byte & 127) * 2 ** shift
      shift += 7
    } while (byte & 128)
    const mapped = index.get(id)
    if (mapped === undefined) throw Error('A block references an unknown palette entry.')
    ids[i] = mapped
    if (mapped && visible[mapped]) count++
  }
  if (pos !== raw.length) throw Error('Block data does not match schematic dimensions.')
  if (!count) throw Error('This schematic has no visible blocks.')
  const grid: Schematic = { width, height, length, count, palette, ids, ...placement(s, version) }
  if (forPlan) {
    const records = blocks.BlockEntities ?? [], actors = s.Entities ?? []
    const extra = [blocks.TileEntities, s.Biomes, s.BiomeData]
    if (!Array.isArray(records) || !Array.isArray(actors) || records.length > 16384 || actors.length > 4096 ||
        (version !== 3 && (records.length || actors.length)) || !grid.pasteOffset ||
        extra.some(v => v && (!Array.isArray(v) || v.length)) ||
        Object.keys(blocks.Palette).some(k => /^(minecraft:)?(cave_air|void_air|structure_void|light)(\[|$)/.test(k)))
      throw Error('This schematic contains data that cannot be preserved in an AI plan.')
    grid.planData = {records,actors,settings:[],
      metadata: version === 3 ? s.Metadata as CompoundTag | undefined : undefined,
      dataVersion: version === 3 ? s.DataVersion as Int32 | undefined : undefined}
  }
  const creatures = readCreatures(s.Entities, grid)
  if (creatures.length) grid.creatures = creatures
  const inventories = readInventories(blocks.BlockEntities ?? blocks.TileEntities, grid, grid.planData?.settings)
  if (inventories.size) grid.inventories = inventories
  return grid
}

// Patch the original typed NBT, not the lossy render grid. Retain unknown entities,
// custom data, inventories, offsets and all unrelated tags in their original order.
export async function editCreatures(file: Blob, grid: Schematic, list: Creature[]) {
  const root = await read(await unpack(file), {rootName:true,endian:'big',compression:null,bedrockLevel:false})
  const s = ((root.data as CompoundTag).Schematic ?? root.data) as CompoundTag
  const existing = s.Entities ?? []
  if (!Array.isArray(existing)) throw Error('Cannot safely edit malformed entity list.')
  const editable = new Set(readCreatures(existing,grid).map(c => c.source))
  const records: CompoundTag[] = []
  const v3 = Number(s.Version) === 3
  existing.forEach((record,i) => {
    if (!editable.has(i)) records.push(record as CompoundTag)
    else {
      const c = list.find(item => item.source === i)
      if (c) records.push(entityTag(c,record as CompoundTag,v3))
    }
  })
  for (const c of list) if (c.source === undefined) records.push(entityTag(c,{},v3))
  s.Entities = records
  return new File([new Uint8Array(await write(root,{compression:'gzip'}))],file instanceof File ? file.name : 'Voxelume.schem')
}
