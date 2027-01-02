import type { Plan } from './generation.ts'

export const sorterRequest = /(?:item|hopper)[ -]sort(?:er|ing)|(?:auto(?:matic)? )?(?:sorting warehouse|sorting storage)|分[類类][倉仓][庫库]|(?:物品|自[動动])分[類类](?:[倉仓][庫库]?|器|系統|系统)?/i
export const vaultRequest = /(?:3\s*[x×*]\s*3|三乘三).{0,36}(?:活塞[門门]|[無无]痕[門门]|piston door|seamless door)|(?:piston door|活塞[門门]).{0,20}3\s*[x×*]\s*3/i

export function translateOps(ops: Plan['ops'], [a,b,c]: number[]): Plan['ops'] {
  return ops.map(([kind,block,x,y,z,X,Y,Z]) => [kind,block,x+a,y+b,z+c,X+a,Y+b,Z+c])
}

export function automationDesign(text: string): (Plan & { summary:string }) | undefined {
  const prompt = text.trim().replace(/^(?:build|make) (?:an? )?|^(?:建造|整|做)(?:一個|一个)?/i, '')
  // Only exact pairs use the local layout. Custom architecture still goes to the provider.
  const parts = prompt.split(/\s*(?:同|和|與|与|、|\+|\band\b)\s*/i)
  if (parts.length === 2 && vaultRequest.test(prompt) && sorterRequest.test(prompt) &&
      parts.every(part => automationDesign(part))) {
    const store = warehouse()
    return { ...store, size:[14,8,26], ops:[...store.ops,...translateOps(vault().ops,[0,0,11])], circuitIntent:text,
      summary:'3×3 vault · Open the door, walk in and release the warehouse intake.' }
  }
  if (/^(?:3\s*[x×*]\s*3|三乘三)\s*(?:(?:[無无]痕|隱藏|隐藏)?活塞[門门]|[無无]痕[門门]|(?:(?:seamless|hidden|flush) )?piston door|seamless door)(?: with a lever)?$/i.test(prompt))
    return { ...vault(), circuitIntent: text, summary: '3×3 · Flip the lever, wait for both leaves to retract, then walk through.' }
  if (/^(?:自[動动])?(?:物品分[類类](?:[倉仓][庫库]?|器)|分[類类][倉仓][庫库])$|^(?:automatic |auto )?(?:item[ -]sort(?:er|ing)(?: warehouse| storage)?|sorting warehouse)$/i.test(prompt))
    return { ...warehouse(), circuitIntent: text, summary: 'Release the intake lever · Iron / Gold / Diamond / Overflow' }
}

function layout(size: number[]) {
  const ops: Plan['ops'] = []
  const put = (b: string, x: number, y: number, z: number, X=x, Y=y, Z=z) =>
    ops.push(['fill', b, x, y, z, X, Y, Z])
  const dust = (x: number, y: number, z: number, sides: string, power: number) => {
    put('smooth_stone', x, y-1, z)
    put(`redstone_wire[power=${power},${sides.split(' ').map(s => s.includes('=') ? s : s+'=side').join(',')}]`, x, y, z)
  }
  const repeat = (x: number, y: number, z: number, delay: number, facing='north', powered=true) => {
    put('smooth_stone', x, y-1, z)
    put(`repeater[facing=${facing},delay=${delay},locked=false,powered=${powered}]`, x, y, z)
  }
  return { size, ops, put, dust, repeat }
}

// Facing +Z. One double extender carries four masonry blocks on slime, an
// opposing honey carriage takes two, and the threshold sinks into the floor.
export function vault(): Plan {
  const { size, ops, put, dust, repeat } = layout([14, 8, 15])
  put('deepslate_tiles', 0,0,0, 13,0,14)
  put('smooth_stone', 0,2,0, 13,2,14)
  put('air', 1,2,2, 1,2,3)
  put('air', 10,2,2, 10,2,3)
  for (const x of [5,9]) put('polished_deepslate', x,2,0, x,2,14)
  put('stone_bricks', 0,3,10, 13,7,10)
  put('air', 6,3,10, 8,6,10)
  put('stone_bricks', 6,6,9, 8,6,9)
  put('gray_glazed_terracotta', 4,6,8, 9,6,8)
  for (const x of [0,5,9,13]) {
    put('polished_deepslate', x,3,11, x,7,11)
    put('cut_copper', x,6,11)
  }
  put('polished_deepslate', 0,7,11, 13,7,11)
  put('stone_bricks', 6,3,9, 8,5,9)
  put('slime_block', 6,4,8, 7,5,8)
  put('honey_block', 8,4,8, 8,5,8)
  function motor(x: number, y: number, z: number, facing: string, dx: number, dy=0) {
    put(`sticky_piston[facing=${facing},extended=true]`, x,y,z)
    put(`piston_head[facing=${facing},type=sticky,short=false]`, x+dx,y+dy,z)
  }
  motor(2,4,8,'east',1)
  motor(4,4,8,'east',1)
  motor(10,4,8,'west',-1)
  for (let x=6; x<=8; x++) {
    motor(x,1,9,'up',0,1)
    repeat(x,1,8,2)
    dust(x,1,7,x===7 ? 'west east north south' : x===6 ? 'east south' : 'west south', x===7 ? 6 : 5)
  }
  put('lever[face=wall,facing=south,powered=true]', 1,4,11)
  // Tap the lever's strongly powered support from behind the wall.
  dust(1,4,9,'west south', 15)
  dust(0,4,9,'north east', 14)
  for (let z=6; z<=8; z++) dust(0,4,z,'north south', 5+z)
  dust(0,4,5,'south east', 10)
  dust(1,4,5,'north east west', 9)
  for (let x=2; x<=4; x++) {
    dust(x,4,5,x===4 ? 'west south' : 'west east south', 10-x)
    // On falling power: release the nose, pull its base back, then release
    // the longer pulse at the intermediate position to collect the payload.
    repeat(x,4,6,x===3 ? 4 : 1)
    repeat(x,4,7,x===3 ? 4 : x===2 ? 3 : 1)
  }
  for (const x of [1,10]) {
    dust(x,3,4,'north south=up', x===1 ? 8 : 6)
    dust(x,2,3,'north south=up', 7)
    dust(x,1,2,`${x===1 ? 'east' : 'west'} south=up`, x===1 ? 6 : 8)
  }
  repeat(2,1,2,1,'west')
  for (let x=3; x<=9; x++) dust(x,1,2,x===7 ? 'west east south' : 'west east', 18-x)
  for (let z=3; z<=6; z++) dust(7,1,z,'north south', 13-z)
  dust(10,4,5,'north south', 5)
  repeat(10,4,6,1)
  repeat(10,4,7,1)
  return { size, ops }
}

export const categories = ['iron_ingot', 'gold_ingot', 'diamond']
export function warehouse(): Plan {
  const { size, ops, put, dust, repeat } = layout([14, 8, 11])
  const inventories: NonNullable<Plan['inventories']> = []
  const hopper = (x: number, y: number, z: number, facing: string, enabled=true) =>
    put(`hopper[facing=${facing},enabled=${enabled}]`, x,y,z)
  const chest = (x: number, y: number, z: number, name: string, items: string[]=[]) => {
    put('chest[facing=south,type=single]', x,y,z)
    inventories.push({ pos:[x,y,z], name, items: items.map((id,slot) => ({ id, slot, count:1 })) })
  }
  put('deepslate_tiles', 0,0,0, 13,0,10)
  put('smooth_stone', 0,1,5, 13,2,10)
  for (const x of [0,13]) put('polished_deepslate', x,1,1, x,6,8)
  put('cut_copper', 0,6,8, 13,6,8)
  put('stone_bricks', 1,5,7)
  put('lever[face=wall,facing=south,powered=true]', 1,5,8)
  chest(1,6,6,'Intake', ['gold_ingot','cobblestone','diamond','iron_ingot','gold_ingot'])
  for (let x=1; x<=11; x++) hopper(x,5,6,'east',x!==1)
  hopper(12,5,6,'down')
  hopper(12,4,6,'down')
  hopper(12,3,6,'south')
  chest(12,3,7,'Overflow')
  categories.forEach((id,n) => {
    const x = 3 + 3*n
    put(['iron_block','gold_block','diamond_block'][n], x,2,8)
    chest(x,3,7,['Iron','Gold','Diamond'][n])
    hopper(x,3,6,'south',false)
    // Prime the extraction hopper: on unlock it pushes one and pulls one.
    inventories.push({ pos:[x,3,6], items:[{slot:0,id,count:1}] })
    hopper(x,4,6,'north')
    inventories.push({ pos:[x,4,6], items:[{slot:0,id,count:41},
      ...[1,2,3,4].map(slot => ({ slot, id:'stick', count:1, name:'Filter key' }))] })
    put('smooth_stone', x,3,5)
    put('comparator[facing=south,mode=compare,powered=true]', x,4,5)
    dust(x,4,4,'north south', 2)
    dust(x,4,3,'north south', 1)
    dust(x,3,2,'north south=up', 0)
    repeat(x,2,3,1,'north',false)
    put('smooth_stone', x,2,4)
    put('redstone_wall_torch[facing=south,lit=true]', x,2,5)
  })
  return { size, ops, inventories }
}
