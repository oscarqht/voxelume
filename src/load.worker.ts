import { compileGenerationPreview, type Plan } from './generation.ts'
import { decode } from './schematic.ts'
import { spawnPoint } from './movement.ts'
import { mesh } from './mesh.ts'

self.onmessage = async ({ data }: MessageEvent<Blob | { plan: Plan; previous?: Plan }>) => {
  try {
    const schematic = await decode(data instanceof Blob ? data : (await compileGenerationPreview(data.plan, data.previous)).file)
    const spawn = spawnPoint(schematic)
    const batches = mesh(schematic)
    self.postMessage(
      { ...schematic, spawn, batches },
      { transfer: [schematic.ids.buffer, ...batches.map((b) => b.vertices.buffer)] },
    )
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error && error.constructor === Error
          ? error.message
          : 'Cannot read this file. Choose a valid Sponge .schem.',
    })
  }
}
