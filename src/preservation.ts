import { lanternSupports } from './buildings.ts'
import { Int8, Int32, read, write, type CompoundTag } from 'nbtify'
import { entityKind, tags } from './entities.ts'
import { inventories } from './inventories.ts'
import { entityTag, readCreatures, settle, type Creature } from './creatures.ts'
import type { Schematic } from './schematic.ts'
import type { Plan } from './generation.ts'

// Only the local import and saved-plan paths carry this envelope. Never send it to the provider.
type Cell = { Pos:Int32Array; State:string; Record?:CompoundTag }
type Archive = { Metadata?:CompoundTag; DataVersion?:Int32; Cells:Cell[]; Entities:CompoundTag[]; Offset:Int32Array }
const invalid = () => Error('Cannot safely preserve imported data.')
const limit = 6 * 1024 * 1024
function check(value:unknown, depth = 0) {
  if (depth > 48) throw invalid()
  if (typeof value === 'string' && /command_block|commandblock_minecart|run_command|clickEvent|click_event|structure_block|jigsaw/i.test(value)) throw invalid()
  if (!value || typeof value !== 'object' || ArrayBuffer.isView(value) || value instanceof Number) return
  for (const [key,v] of Object.entries(value)) {
    if (/^(command|lastoutput|clickEvent|click_event|__proto__|constructor|prototype)$/i.test(key)) throw invalid()
    check(v,depth+1)
  }
}
async function pack(value:Archive) {
  check(value)
  const bytes = await write(value)
  if (bytes.length > limit) throw invalid()
  let text = ''
  for (let i=0;i<bytes.length;i+=8192) text += String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(text)
}
function index(pos:Int32Array, size:number[]) {
  if (!(pos instanceof Int32Array) || pos.length !== 3 || pos.some((v,i)=>v<0 || v>=size[i])) throw invalid()
  return pos[0]+size[0]*(pos[2]+size[2]*pos[1])
}
export async function restore(encoded:string, size:number[]) {
  if (typeof encoded !== 'string' || encoded.length > limit*4/3) throw invalid()
  const bytes = Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
  const archive = (await read(bytes,{compression:null,endian:'big',rootName:true,bedrockLevel:false})).data as Archive
  check(archive)
  const {Cells,Entities,Offset} = archive
  if (archive.DataVersion !== undefined && !(archive.DataVersion instanceof Int32)) throw invalid()
  if (archive.Metadata !== undefined && (!archive.Metadata || typeof archive.Metadata !== 'object' || Array.isArray(archive.Metadata))) throw invalid()
  if (!Array.isArray(Cells) || Cells.length>16384 || !Array.isArray(Entities) || Entities.length>4096 || !(Offset instanceof Int32Array) || Offset.length!==3) throw invalid()
  const cells = new Map<number,Cell>()
  for (const cell of Cells) {
    const i = index(cell.Pos,size)
    if (cells.has(i) || typeof cell.State !== 'string' || !/^[a-z0-9_.:/-]+(\[[a-z0-9_=,.-]+\])?$/.test(cell.State) ||
      (cell.Record && index(cell.Record.Pos as Int32Array,size)!==i)) throw invalid()
    cells.set(i,cell)
  }
  for (const e of Entities) if (typeof e.Id !== 'string' || !Array.isArray(e.Pos) || e.Pos.length!==3 || !e.Pos.every(Number.isFinite)) throw invalid()
  return {cells,archive}
}

// Compare serialized tags, not JSON: byte/short/int widths and typed arrays matter.
export async function identical(a:CompoundTag,b:CompoundTag) {
  const x = await write(a), y = await write(b)
  return x.length === y.length && x.every((v,i)=>v===y[i])
}
export async function capture(grid:Schematic, plan:Plan, supported:(s:string)=>string|undefined) {
  const {ids,palette,planData,creatures,width:w,length:d} = grid
  const cells = new Map<number,Cell>()
  // Imported beds without a part are literal cells, not requests to place a pair.
  const unsupported = palette.map(s=>supported(s) !== s || s.length>160 ||
    (/_bed(\[|$)/.test(s) && !s.includes('part=')))
  const hanging = palette.map(s=>/^(soul_)?lantern\[/.test(s) && s.includes('hanging=true'))
  const supports = hanging.some(Boolean) ? lanternSupports(palette) : undefined
  const reserve = (i:number, Record?:CompoundTag) => {
    if (cells.size>=16384 && !cells.has(i)) throw invalid()
    cells.set(i,{Pos:new Int32Array([i%w,Math.floor(i/(w*d)),Math.floor(i/w)%d]),State:palette[ids[i]],...(Record && {Record})})
  }
  // Keep unsupported hanging fixtures verbatim rather than adding support blocks.
  if (supports || unsupported.some(Boolean)) ids.forEach((id,i)=>{
    if (unsupported[id] || (hanging[id] && !supports?.[ids[i+w*d]])) reserve(i)
  })
  const settings = new Map(planData?.settings.map(s=>[s.pos.join(),s]))
  const seen = new Set<number>()
  for (const record of planData?.records ?? []) {
    const i = index(record.Pos as Int32Array,plan.size)
    if (!ids[i] || seen.has(i)) throw invalid()
    seen.add(i)
    const state = palette[ids[i]], name = state.split('[')[0], kind = entityKind(name)
    const config = settings.get(String(record.Pos)), inv = grid.inventories?.get(i)
    const stock = inv && (inv.name || inv.items.length) ? inv : undefined
    if (kind && !cells.has(i) && (!stock || (plan.inventories?.length ?? 0)<1200) && (!config || (plan.entities?.length ?? 0)<1200)) {
      try {
        if (stock) inventories([stock],plan.size,()=>name)
        const rebuilt = {Id:'minecraft:'+kind,Pos:record.Pos,Data:tags(kind,stock,config)}
        if (await identical(record,rebuilt)) {
          if (stock) (plan.inventories ??= []).push(stock)
          if (config) (plan.entities ??= []).push(config)
          continue
        }
      } catch { /* Nonstandard data remains attached to the original cell. */ }
    }
    reserve(i,record)
  }
  const Entities = planData?.actors ?? []
  if (creatures?.length) plan.creatures = creatures
  const Metadata = planData?.metadata, DataVersion = planData?.dataVersion
  if (Metadata || (DataVersion && Number(DataVersion)!==3955) || cells.size || Entities.length || grid.pasteOffset?.join() !== [-Math.floor(w/2),0,-d].join())
    plan.preserved = await pack({...(Metadata && {Metadata}),...(DataVersion && {DataVersion}),Cells:[...cells.values()],Entities,Offset:new Int32Array(grid.pasteOffset!)})
  return cells
}

// The model only needs safe identifiers and coordinates, never profiles, trades or item tags.
export async function importContext(plan:Plan) {
  if (!plan.preserved) return
  const {archive} = await restore(plan.preserved,plan.size)
  const moves = new Map(plan.moves?.map(m=>[m.source,m.pos]))
  return {
    protectedCells:archive.Cells.slice(0,256).map(c=>[...c.Pos]),
    actors:archive.Entities.slice(0,256).map((e,source)=>({source,
      type:/^minecraft:[a-z0-9_]{1,64}$/.test(String(e.Id)) ? e.Id : 'other',pos:moves.get(source) ?? e.Pos})),
  }
}
export type ActorEdit = {source:number; pos:number[]; rotation?:number}
export function mergeActors(original:CompoundTag[], grid:Pick<Schematic,'width'|'height'|'length'|'ids'|'palette'>, list:Creature[], moves:ActorEdit[]) {
  const known = new Map(readCreatures(original,grid).map(c=>[c.source,c]))
  const records = original.slice(), used = new Set<number>()
  for (const c of list) {
    if (c.source === undefined) { records.push(entityTag(c)); continue }
    const old = known.get(c.source)
    if (!old || old.type!==c.type || used.has(c.source)) throw invalid()
    used.add(c.source)
    if (old.x!==c.x || old.y!==c.y || old.z!==c.z || old.yaw!==c.yaw) {
      if (settle(c,grid).y !== c.y) throw invalid()
      records[c.source]=entityTag(c,original[c.source])
    }
  }
  if (used.size!==known.size) throw Error('Keep imported creature source IDs to preserve their data.')
  if (!Array.isArray(moves) || moves.length>4096) throw invalid()
  for (const {source,pos,rotation} of moves) {
    const r = original[source]
    if (!Number.isInteger(source) || !r || used.has(source) || !Array.isArray(pos) || pos.length!==3 ||
      pos.some((n,i)=>!Number.isFinite(n) || n<0 || n>=[grid.width,grid.height,grid.length][i])) throw invalid()
    used.add(source)
    const data = {...r.Data as CompoundTag}
    if (rotation !== undefined) {
      if (!/^minecraft:(glow_)?item_frame$/.test(String(r.Id)) || !Number.isInteger(rotation) || rotation<0 || rotation>7) throw invalid()
      data.ItemRotation = new Int8(rotation)
    }
    const old = r.Pos as number[]
    for (const [i,key] of ['TileX','TileY','TileZ'].entries()) {
      if (data[key]===undefined) continue
      const delta = pos[i]-old[i]
      if (!Number.isInteger(delta) || !(data[key] instanceof Int32)) throw invalid()
      data[key] = new Int32(Number(data[key])+delta)
    }
    records[source]={...r,Pos:pos,...((r.Data || rotation!==undefined) && {Data:data})}
  }
  return records
}
