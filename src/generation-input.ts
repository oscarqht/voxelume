import { capture, identical } from './preservation.ts'
import { capacity } from './capacity.ts'
import { decode } from './schematic.ts'
import { blockState, compile, type Plan, type Turn } from './generation.ts'

// Bound only the outgoing context. Never mutate persisted turns or their media.
export function providerContext(turns: Turn[], current: string[]) {
  let slots = 10 - current.length, bytes = 22 * 1024 * 1024 - current.join('').length
  return turns.slice(-10).reverse().map(turn => ({...turn, references:turn.references.filter(url => {
    if (!slots || url.length > bytes) return false
    slots--; bytes -= url.length; return true
  })})).reverse()
}

export async function importedPlan(file: File) {
  const grid = await decode(file, true)
  const {width:w, height:h, length:d, ids, palette} = grid
  const plan: Plan = {size:[w,h,d], ops:[]}
  const protectedCells = await capture(grid,plan,blockState)
  for (let i=0;i<ids.length;) {
    const start=i, id=ids[i++], x=start%w, y=Math.floor(start/(w*d)), z=Math.floor(start/w)%d
    if (protectedCells.has(start)) continue
    while (i%w && ids[i]===id && !protectedCells.has(i)) i++
    if (id) plan.ops.push(['fill',palette[id],x,y,z,x+i-start-1,y,z])
    if (plan.ops.length % 1024 === 0) capacity(plan.size,plan.ops.length)
  }
  const rebuilt = await decode((await compile(plan)).file, true)
  if (grid.pasteOffset?.join() !== rebuilt.pasteOffset?.join()) throw Error('Lossy paste offset conversion')
  const ordered = (g:typeof grid) => [...g.planData!.records].sort((a,b)=>String(a.Pos).localeCompare(String(b.Pos)))
  if (!await identical({blocks:ordered(grid),actors:grid.planData!.actors}, {blocks:ordered(rebuilt),actors:rebuilt.planData!.actors}))
    throw Error('Lossy block entity conversion')
  if (ids.some((id,i)=>palette[id]!==rebuilt.palette[rebuilt.ids[i]])) throw Error('Lossy conversion')
  return plan
}
