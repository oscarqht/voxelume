import sharp from 'sharp'
import { decode } from '../../../src/schematic.ts'

// Render a small isometric view of the actual compiled blocks, not the provider's
// raw plan. Coarsen large schematics to at most 48 cells on each axis.
export async function modelThumbnail(file: File) {
  const { ids, palette, width, height, length } = await decode(file)
  const step = Math.ceil(Math.max(width, height, length) / 48)
  const w = Math.ceil(width / step), h = Math.ceil(height / step), d = Math.ceil(length / step)
  const voxels = new Uint16Array(w*h*d)
  const plane = width * length
  for (let i = 0; i < ids.length; i++) {
    if (!ids[i]) continue
    const x = Math.floor((i % width) / step), y = Math.floor(Math.floor(i / plane) / step)
    const z = Math.floor((Math.floor(i / width) % length) / step)
    voxels[(y*d+z)*w+x] = ids[i]
  }
  const faces: string[] = [], colors = palette.map(name => {
    if (/water|blue|lapis|ice/.test(name)) return [72, 142, 221]
    if (/leaves|grass|moss|green/.test(name)) return [101, 165, 94]
    if (/sand|gold|yellow/.test(name)) return [218, 184, 112]
    if (/wood|log|planks|dirt/.test(name)) return [163, 119, 81]
    if (/red|bricks|copper|lava/.test(name)) return [187, 104, 84]
    if (/quartz|white|snow/.test(name)) return [222, 226, 230]
    return [155, 167, 182]
  })
  const point = (x: number,y: number,z: number) => [2*(x-z), x+z-2*y]
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  const face = (id: number, shade: number, ...vertices: number[][]) => {
    for (const [x,y] of vertices) { minX = Math.min(minX,x); maxX = Math.max(maxX,x); minY = Math.min(minY,y); maxY = Math.max(maxY,y) }
    faces.push(`<polygon points="${vertices.join(' ')}" fill="rgb(${colors[id].map(c => Math.round(c*shade)).join(',')})"/>`)
  }
  for (let y=0;y<h;y++) for (let z=0;z<d;z++) for (let x=0;x<w;x++) {
    const i=(y*d+z)*w+x, id=voxels[i]
    if (!id) continue
    const a=point(x,y+1,z), b=point(x+1,y+1,z), c=point(x+1,y+1,z+1), e=point(x,y+1,z+1)
    if (!voxels[i+w*d]) face(id,1,a,b,c,e)
    if (x===w-1 || !voxels[i+1]) face(id,.70,b,c,point(x+1,y,z+1),point(x+1,y,z))
    if (z===d-1 || !voxels[i+w]) face(id,.85,e,c,point(x+1,y,z+1),point(x,y,z+1))
  }
  const box = faces.length ? `${minX-3} ${minY-3} ${maxX-minX+6} ${maxY-minY+6}` : '0 0 16 16'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="${box}">${faces.join('')}</svg>`
  return sharp(Buffer.from(svg)).flatten({ background: '#202938' }).jpeg({ quality: 85 }).toBuffer()
}
