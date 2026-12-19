import { FBXExporter } from '@comfyorg/fbx-exporter-three'
import { strToU8, zipSync } from 'fflate'
import { BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js'
import { PLYExporter } from 'three/addons/exporters/PLYExporter.js'
import { stride, type Batch } from './mesh.ts'
import { surfaces, type Pack } from './textures.ts'

function decodeURIData(uri: string) {
  return Uint8Array.from(atob(uri.split(',')[1]), (c) => c.charCodeAt(0))
}

// Rebuild only the block batches, without viewer shaders or scene objects.
export async function visualFile(batches: Batch[], pack: Pack, format: string) {
  if (!batches.length) throw Error('No visible blocks. Load a model first.')
  const root = new Group(),
    map = surfaces(batches[0].tiles, pack)
  const atlas: HTMLCanvasElement = map.image
  map.name = 'atlas'
  const materials: string[] = [],
    meshes: Mesh<BufferGeometry, MeshStandardMaterial>[] = []
  try {
    for (const { vertices, group } of batches) {
      const geo = new BufferGeometry(),
        transparent = group === 1 || group === 2
      const material = new MeshStandardMaterial({
        map,
        transparent,
        opacity: transparent ? 0.65 : 1,
        alphaTest: transparent ? 0 : 0.4,
      })
      const mesh = new Mesh(geo, material)
      mesh.name = material.name = `Blocks_${meshes.length}`
      meshes.push(mesh)
      root.add(mesh)
      materials.push(`newmtl ${material.name}\nKd 1 1 1\nd ${material.opacity}\nmap_Kd atlas.png\n`)
      const positions: number[] = [],
        normals: number[] = [],
        uv: number[] = [],
        indices: number[] = [],
        colors: number[] = []
      const pixels =
        format === 'ply' ? atlas.getContext('2d')!.getImageData(0, 0, atlas.width, atlas.height).data : null
      const color = new Color()
      for (let offset = 0; offset < vertices.length; offset += stride) {
        const v = vertices.subarray(offset, offset + stride),
          i = offset / stride
        positions.push(v[0], v[1], v[2])
        normals.push(v[3], v[4], v[5])
        uv.push(v[9], v[10])
        if (i % 4 === 0) indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
        if (pixels) {
          const idx =
            4 * (Math.floor((1 - v[10]) * atlas.height) * atlas.width + Math.floor(v[9] * atlas.width))
          color.setRGB(pixels[idx] / 255, pixels[idx + 1] / 255, pixels[idx + 2] / 255).convertSRGBToLinear()
          colors.push(color.r, color.g, color.b)
        }
      }
      geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
      geo.setAttribute('normal', new Float32BufferAttribute(normals, 3))
      geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
      if (colors.length) geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
      geo.setIndex(indices)
    }
    if (format === 'obj')
      return zipSync({
        'model.obj': strToU8('mtllib model.mtl\n' + new OBJExporter().parse(root)),
        'model.mtl': strToU8(materials.join('\n')),
        'atlas.png': decodeURIData(atlas.toDataURL()),
      })
    if (format === 'ply') {
      root.rotation.x = -Math.PI / 2
      root.updateMatrixWorld()
      const data = new PLYExporter().parse(root, () => {}, {
        binary: true,
        littleEndian: true,
        excludeAttributes: ['uv'],
      })
      if (!data) throw Error('Cannot write PLY. Try GLB instead.')
      return new Uint8Array(data)
    }
    if (format === 'fbx')
      return await new FBXExporter().parseAsync(root, { embedTextures: true, unitScale: 100 })
    const result = await new GLTFExporter().parseAsync(root, { binary: format === 'glb' })
    if (result instanceof ArrayBuffer) return new Uint8Array(result)
    const files: Record<string, Uint8Array> = {}
    for (const [key, extension] of [
      ['buffers', 'bin'],
      ['images', 'png'],
    ]) {
      ;(result[key] as { uri: string }[]).forEach((entry: { uri: string }, i: number) => {
        const path = `${key}${i}.${extension}`
        files[path] = decodeURIData(entry.uri)
        entry.uri = path
      })
    }
    files['model.gltf'] = strToU8(JSON.stringify(result))
    return zipSync(files)
  } finally {
    map.dispose()
    meshes.forEach((mesh) => {
      mesh.geometry.dispose()
      mesh.material.dispose()
    })
  }
}
