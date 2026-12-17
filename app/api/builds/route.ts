import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { compile } from '../../../src/generation'

const root = () => process.env.VOXELUME_BUILD_DIR || join(process.cwd(), '.voxelume', 'builds')
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const valid = (s: unknown): s is string => typeof s === 'string' && uuid.test(s)
const bad = () => Response.json({ error: 'Invalid build request' }, { status: 400 })
function failure(e: unknown) {
  const missing = (e as NodeJS.ErrnoException)?.code === 'ENOENT'
  return Response.json({ error: missing ? 'Version not found' : 'Storage unavailable' }, { status: missing ? 404 : 500 })
}
const read = async (dir: string, file: string) => JSON.parse(await readFile(join(dir, file), 'utf8'))

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams
  const id = query.get('id')
  try {
    if (id === null) {
      await mkdir(root(), { recursive: true })
      const rows = []
      for (const key of await readdir(root())) {
        if (!valid(key)) continue
        try { rows.push(await read(join(root(), key), 'meta.json')) }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
      }
      // Older generations linked each result through a midpoint. Skip those
      // links in memory without rewriting the stored snapshots.
      const byId = new Map(rows.map(row => [row.id, row]))
      const completed = rows.filter(row => row.stage === 'Completed')
      for (const row of completed) {
        let parent = byId.get(row.parent)
        const seen = new Set([row.id])
        while (parent?.stage === 'Intermediate' && !seen.has(parent.id)) {
          seen.add(parent.id)
          parent = byId.get(parent.parent)
        }
        row.parent = parent?.stage === 'Completed' && parent.id !== row.id ? parent.id : null
      }
      return Response.json(completed.sort((a, b) => b.created - a.created), { headers: { 'Cache-Control': 'no-store' } })
    }
    if (!valid(id)) return bad()
    const dir = join(root(), id)
    const meta = await read(dir, 'meta.json')
    const part = query.get('part')
    if (part === 'plan') return Response.json(await read(dir, 'plan.json'))
    if (part === 'image') return new Response(new Uint8Array(await readFile(join(dir, 'preview.jpg'))), { headers: { 'Content-Type': 'image/jpeg' } })
    if (part !== 'file') return bad()
    return new Response(new Uint8Array(await readFile(join(dir, 'build.schem'))), { headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(meta.name).replaceAll("'", '%27')}.schem`,
    } })
  } catch (e) { return failure(e) }
}

async function mutate(request: Request) {
  const length = Number(request.headers.get('content-length'))
  if (!length || length > 2_000_000 || request.headers.get('content-type') !== 'application/json') return bad()
  const body = await request.json().catch(() => null)
  if (!valid(body?.id)) return bad()
  const { id, group, iteration, parent, stage } = body
  const dir = join(root(), id)
  try {
    if (request.method === 'DELETE') {
      const trash = join(root(), '.' + crypto.randomUUID())
      await rename(dir, trash)
      await rm(trash, { recursive: true })
      return Response.json({ id })
    }
    const name = typeof body.name === 'string' && body.name.trim()
    if (!name || name.length > 80 || /[\x00-\x1f/\\]/.test(name)) return bad()
    if (request.method === 'PATCH') {
      const meta = await read(dir, 'meta.json')
      const temp = join(dir, crypto.randomUUID())
      await writeFile(temp, JSON.stringify({ ...meta, name }))
      await rename(temp, join(dir, 'meta.json'))
      return Response.json({ name })
    }
    if (!valid(group) || !valid(iteration) || (parent !== null && !valid(parent)) ||
        stage !== 'Completed' || typeof body.image !== 'string') return bad()
    const result = await compile(body.plan).catch(() => null)
    if (!result) return bad()
    const image = await sharp(Buffer.from(body.image, 'base64'), { limitInputPixels: 640 * 640 })
      .jpeg({ quality: 88 }).toBuffer().catch(() => null)
    if (!image) return bad()
    await mkdir(root(), { recursive: true })
    // Publish the whole immutable snapshot at once. A repeated ID cannot replace a nonempty directory.
    const temp = join(root(), '.' + crypto.randomUUID())
    await mkdir(temp)
    try {
      const meta = { id, group, iteration, parent, stage, name, created: Date.now(), size: result.plan.size }
      await writeFile(join(temp, 'build.schem'), new Uint8Array(await result.file.arrayBuffer()))
      await writeFile(join(temp, 'preview.jpg'), image)
      await writeFile(join(temp, 'plan.json'), JSON.stringify(result.plan))
      await writeFile(join(temp, 'meta.json'), JSON.stringify(meta))
      await rename(temp, dir)
      return Response.json(meta, { status: 201 })
    } catch (e) {
      await rm(temp, { recursive: true, force: true })
      if (['ENOTEMPTY', 'EEXIST'].includes((e as NodeJS.ErrnoException).code || '')) return new Response(null, { status: 409 })
      throw e
    }
  } catch (e) { return failure(e) }
}
export { mutate as POST, mutate as PATCH, mutate as DELETE }
