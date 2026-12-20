import { blockImages } from '../../../src/block-images.ts'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { compile } from '../../../src/generation.ts'
import { decode } from '../../../src/schematic.ts'

const uuid = () => crypto.randomUUID()
const valid = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s)
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })
const bad = () => json({ error: 'Invalid Model request or unsupported file.' }, 400)
const conflict = () => json({ error: 'The library changed. Reopen the Model before editing.' }, 409)

// Keep the catalogue, active pointer, snapshot and corresponding turn in one commit.
function transaction(work: (db: DatabaseSync) => Response) {
  const root = process.env.VOXELUME_BUILD_DIR || join(process.cwd(), '.voxelume', 'builds')
  let db: DatabaseSync | undefined
  try {
    mkdirSync(root, { recursive: true })
    db = new DatabaseSync(join(root, 'models.sqlite'))
    db.exec(`PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT,rev INTEGER DEFAULT 1);
      CREATE TABLE IF NOT EXISTS models(id TEXT PRIMARY KEY,name TEXT,project TEXT REFERENCES projects ON DELETE SET NULL,active TEXT,updated INTEGER,rev INTEGER DEFAULT 1,imported INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS appearance(model TEXT PRIMARY KEY REFERENCES models ON DELETE CASCADE, settings TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS packs(model TEXT PRIMARY KEY REFERENCES models ON DELETE CASCADE, name TEXT NOT NULL, zip BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS covers(model TEXT PRIMARY KEY REFERENCES models ON DELETE CASCADE, token TEXT NOT NULL, image BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,model TEXT REFERENCES models ON DELETE CASCADE,created INTEGER,parent TEXT,dimensions TEXT,plan TEXT,image BLOB,file BLOB,metadata TEXT);
      CREATE TABLE IF NOT EXISTS turns(model TEXT REFERENCES models ON DELETE CASCADE,body TEXT);
      CREATE INDEX IF NOT EXISTS version_owner ON versions(model);
      CREATE INDEX IF NOT EXISTS turn_owner ON turns(model);
      CREATE TABLE IF NOT EXISTS migrated(id TEXT PRIMARY KEY);`)
    const seen = db.prepare('SELECT 1 FROM migrated WHERE id=?')
    const legacy = readdirSync(root)
      .filter((id) => valid(id) && !seen.get(id))
      .map((id) => {
        const load = (part: string) => readFileSync(join(root, id, part))
        return { id, load, meta: JSON.parse(load('meta.json').toString()) }
      })
      .sort((a, b) => a.meta.created - b.meta.created)
    const byId = new Map(legacy.map(({id, meta}) => [id, meta]))
    for (const { id, load, meta } of legacy) {
      db.prepare('INSERT INTO migrated VALUES(?)').run(id)
      if (meta.stage !== 'Completed') continue
      // Retain raw metadata but link completed versions past historical drafts.
      let parent = meta.parent
      const visited = new Set([id])
      while (valid(parent) && !visited.has(parent) && byId.get(parent)?.stage === 'Intermediate') {
        visited.add(parent)
        parent = byId.get(parent).parent
      }
      const model = valid(meta.group) ? meta.group : id
      db.prepare(
        `INSERT INTO models(id,name,active,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        active=excluded.active,name=excluded.name,updated=excluded.updated,rev=rev+1 WHERE excluded.updated>=models.updated`,
      ).run(model, meta.name, id, meta.created)
      db.prepare('INSERT INTO versions VALUES(?,?,?,?,?,?,?,?,?)').run(
        id,
        model,
        meta.created,
        valid(parent) && !visited.has(parent) ? parent : null,
        JSON.stringify(meta.size),
        load('plan.json').toString(),
        load('preview.jpg'),
        load('build.schem'),
        JSON.stringify(meta),
      )
    }
    const response = work(db)
    db.exec(response.ok ? 'COMMIT' : 'ROLLBACK')
    return response
  } catch {
    return json({ error: 'Library storage unavailable. Check disk space and permissions.' }, 500)
  } finally {
    db?.close()
  }
}

const switches = ['clouds', 'cloudShade', 'haze', 'reflections', 'shadows', 'ao', 'bloom']
const backgrounds = ['sky', '#f2f2ee', '#c9bfb4', '#aab8c6', '#39414c', '#c1d9cd', '#d5c9e6']
function validSettings(value: Record<string, unknown>) {
  const range = (n: unknown, min: number, max: number) =>
    typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max
  return value && Object.keys(value).length === switches.length + 5 &&
    switches.every(key => typeof value[key] === 'boolean') && backgrounds.includes(value.background as string) &&
    range(value.minutes, 0, 1439) && range(value.angle, 0, 360) &&
    range(value.elevation, -64, 320) && range(value.exposure, 30, 170)
}

// A settings-only write never touches the potentially large ZIP or the model revision.
export async function PUT(request: Request) {
  const id = new URL(request.url).searchParams.get('id')
  const raw = request.headers.get('X-Settings')
  const name = request.headers.get('X-Pack')
  if (!valid(id) || !raw || raw.length > 1024) return bad()
  let settings: string, zip: Uint8Array | undefined
  try {
    const values = JSON.parse(raw)
    if (!validSettings(values)) return bad()
    settings = JSON.stringify(values)
    if (name) {
      const filename = decodeURIComponent(name)
      if (filename.length > 255 || /[\\/\x00-\x1f]/.test(filename) || !/\.zip$/i.test(filename)) return bad()
      const length = Number(request.headers.get('content-length'))
      if (!(length > 0 && length <= 64 * 1024 ** 2)) return bad()
      const file = await request.blob()
      if (file.size !== length) return bad()
      for await (const { png } of blockImages(file)) {
        try {
          await sharp(png, { limitInputPixels: 256 * 2048 }).raw().toBuffer()
          zip = new Uint8Array(await file.arrayBuffer())
          break
        } catch { /* Try another compatible block. */ }
      }
      if (!zip) return bad()
    }
  } catch { return bad() }
  return transaction(db => {
    if (!db.prepare('SELECT 1 FROM models WHERE id=?').get(id)) return json({ error: 'Model not found' }, 404)
    db.prepare('INSERT OR REPLACE INTO appearance VALUES(?,?)').run(id, settings)
    if (zip) db.prepare('INSERT OR REPLACE INTO packs VALUES(?,?,?)').run(id, name, zip)
    else if (name === '') db.prepare('DELETE FROM packs WHERE model=?').run(id)
    return json({ ok: true })
  })
}

export function GET(request: Request) {
  const q = new URL(request.url).searchParams
  const id = q.get('id'),
    part = q.get('part')
  return transaction((db) => {
    if (!id)
      return json({
        projects: db.prepare('SELECT * FROM projects ORDER BY name').all(),
        models: db
          .prepare(
            `SELECT m.*,dimensions,(SELECT token FROM covers WHERE model=m.id) AS cover,(SELECT count(*) FROM versions WHERE model=m.id) AS total FROM models m LEFT JOIN versions v ON v.id=m.active ORDER BY updated DESC`,
          )
          .all(),
      })
    if (part === 'appearance') {
      const row = db.prepare(`SELECT settings,packs.name AS filename,zip FROM models
        LEFT JOIN appearance ON appearance.model=models.id LEFT JOIN packs ON packs.model=models.id
        WHERE models.id=?`).get(id)
      if (!row) return json({ error: 'Model not found' }, 404)
      return new Response(row.zip ? new Uint8Array(row.zip as Uint8Array) : null, {
        headers: {
          'Cache-Control': 'no-store', 'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff',
          'X-Settings': String(row.settings ?? 'null'), 'X-Pack': String(row.filename ?? ''),
        },
      })
    }
    if (part === 'cover') {
      const row = db.prepare('SELECT image FROM covers WHERE model=?').get(id)
      if (!row) return json({ error: 'Thumbnail not found' }, 404)
      return new Response(new Uint8Array(row.image as Uint8Array), {
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' },
      })
    }
    if (part === 'file' || part === 'image') {
      const row = db
        .prepare(`SELECT ${part} AS bytes,name FROM versions v JOIN models m ON m.id=v.model WHERE v.id=?`)
        .get(id)
      if (!row) return json({ error: 'Version not found' }, 404)
      return new Response(new Uint8Array(row.bytes as Uint8Array), {
        headers:
          part === 'image'
            ? { 'Content-Type': 'image/jpeg' }
            : {
                'Content-Type': 'application/octet-stream',
                'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(String(row.name))}.schem`,
              },
      })
    }
    const model = db.prepare('SELECT * FROM models WHERE id=?').get(id)
    if (!model) return json({ error: 'Model not found' }, 404)
    const version = q.get('version') || model.active
    const snapshot = db.prepare('SELECT plan FROM versions WHERE model=? AND id=?').get(id, version)
    if (version && !snapshot) return bad()
    return json({
      ...model,
      version,
      plan: JSON.parse(String(snapshot?.plan ?? null)),
      versions: db
        .prepare(
          'SELECT id,created,parent,dimensions,metadata FROM versions WHERE model=? ORDER BY created DESC,rowid DESC',
        )
        .all(id),
      turns: db
        .prepare('SELECT body FROM turns WHERE model=? ORDER BY rowid')
        .all(id)
        .map((t) => JSON.parse(String(t.body))),
    })
  })
}

async function previewImage(data: string) {
  return sharp(Buffer.from(data, 'base64'), { limitInputPixels: 640 * 640 })
    .jpeg()
    .toBuffer()
}

async function snapshot(body: any) {
  const image = await previewImage(body.image)
  if (body.action === 'import') {
    const file = Buffer.from(body.file, 'base64')
    const grid = await decode(new Blob([new Uint8Array(file)]))
    return { image, file, plan: null, size: [grid.width, grid.height, grid.length] }
  }
  const result = await compile(body.plan)
  return {
    image,
    file: Buffer.from(await result.file.arrayBuffer()),
    plan: JSON.stringify(result.plan),
    size: result.plan.size,
  }
}

export async function POST(request: Request) {
  if (
    request.headers.get('content-type') !== 'application/json' ||
    Number(request.headers.get('content-length')) > 48 * 1024 * 1024
  )
    return bad()
  const b = await request.json().catch(() => null)
  if (b?.action !== 'moveMany' && !valid(b?.id)) return bad()
  const { action, id, rev, version, project = null, turn } = b
  const name = typeof b.name === 'string' ? b.name.trim() : ''
  if (
    ['project', 'renameProject', 'create', 'import', 'rename', 'duplicate'].includes(action) &&
    (!name || name.length > 80 || /[\x00-\x1f/\\]/.test(name))
  )
    return bad()
  if (['delete', 'deleteProject', 'clear'].includes(action) && b.confirm !== true) return bad()
  if (
    turn &&
    (typeof turn.text !== 'string' ||
      typeof turn.reply !== 'string' ||
      !Array.isArray(turn.references) ||
      turn.references.length > 10 ||
      turn.references.some(
        (r: unknown) =>
          typeof r !== 'string' ||
          !/^data:(image\/(png|jpeg|webp)|video\/(mp4|webm|quicktime));base64,[a-zA-Z0-9+/]+=*$/.test(r),
      ))
  )
    return bad()
  if (action === 'cover') {
    if (!valid(version) || typeof b.image !== 'string' || b.image.length > 2_000_000) return bad()
    const image = await previewImage(b.image).catch(() => null)
    if (!image) return bad()
    return transaction((db) => {
      if (!db.prepare('SELECT 1 FROM models WHERE id=? AND active=? AND rev=?').get(id, version, rev))
        return conflict()
      // Replacing a cover must not advance the model's edit revision.
      const token = uuid()
      db.prepare('INSERT OR REPLACE INTO covers(model,token,image) VALUES(?,?,?)').run(id, token, image)
      return json({ cover: token })
    })
  }
  const snap = ['save', 'import'].includes(action) ? await snapshot(b).catch(() => null) : undefined
  if (snap === null || (snap && !valid(version))) return bad()
  return transaction((db) => {
    const run = (sql: string, ...args: (string | number | null | Uint8Array)[]) =>
      db.prepare(sql).run(...args)
    const now = Date.now()
    if (
      project !== null &&
      (!valid(project) || !db.prepare('SELECT 1 FROM projects WHERE id=?').get(project))
    )
      return conflict()
    if (action === 'moveMany') {
      if (!Array.isArray(b.items) || !b.items.length || !('project' in b)) return bad()
      // Validate the whole selection before writing: a stale card must cancel the entire move.
      const ids = new Set<string>()
      const lookup = db.prepare('SELECT rev FROM models WHERE id=?')
      for (const item of b.items) {
        if (!valid(item?.id) || !Number.isInteger(item.rev) || ids.has(item.id)) return bad()
        if (lookup.get(item.id)?.rev !== item.rev) return conflict()
        ids.add(item.id)
      }
      const move = db.prepare('UPDATE models SET project=?,updated=?,rev=rev+1 WHERE id=? AND project IS NOT ?')
      for (const model of ids) move.run(project, now, model, project)
      return json({ ok: true })
    }
    if (action === 'project')
      return run('INSERT OR IGNORE INTO projects(id,name) VALUES(?,?)', id, name).changes
        ? json({ id })
        : conflict()
    if (action === 'renameProject' || action === 'deleteProject') {
      if (db.prepare('SELECT rev FROM projects WHERE id=?').get(id)?.rev !== rev || !Number.isInteger(rev))
        return conflict()
      if (action === 'renameProject') run('UPDATE projects SET name=?,rev=rev+1 WHERE id=?', name, id)
      else {
        run('UPDATE models SET project=NULL,rev=rev+1 WHERE project=?', id)
        run('DELETE FROM projects WHERE id=?', id)
      }
      return json({ id })
    }
    if (action === 'create' || action === 'import') {
      if (
        !run(
          'INSERT OR IGNORE INTO models(id,name,project,updated,imported) VALUES(?,?,?,?,?)',
          id,
          name,
          project,
          now,
          Number(action === 'import'),
        ).changes
      )
        return conflict()
      if (!snap) return json({ id, rev: 1 })
    } else {
      const m = db.prepare('SELECT * FROM models WHERE id=?').get(id)
      if (!m || m.rev !== rev) return conflict()
      if (action === 'delete') {
        run('DELETE FROM models WHERE id=?', id)
        return json({ id })
      }
      if (action === 'clear') run('DELETE FROM turns WHERE model=?', id)
      else if (action === 'rename') run('UPDATE models SET name=? WHERE id=?', name, id)
      else if (action === 'move') run('UPDATE models SET project=? WHERE id=?', project, id)
      else if (action === 'restore' || action === 'duplicate') {
        if (!valid(version) || !db.prepare('SELECT 1 FROM versions WHERE model=? AND id=?').get(id, version))
          return bad()
        if (action === 'duplicate') {
          const copy = uuid(),
            v = uuid()
          run(
            'INSERT INTO models(id,name,project,active,updated,imported) VALUES(?,?,?,?,?,?)',
            copy,
            name,
            StringOrNull(m.project),
            v,
            now,
            Number(m.imported),
          )
          run(
            'INSERT INTO versions SELECT ?,?,?,NULL,dimensions,plan,image,file,NULL FROM versions WHERE id=?',
            v,
            copy,
            now,
            version,
          )
          return json({ id: copy })
        }
        run('UPDATE models SET active=? WHERE id=?', version, id)
      } else if (action !== 'save' || b.parent !== m.active) return conflict()
    }
    if (snap) {
      if (
        !run(
          'INSERT OR IGNORE INTO versions VALUES(?,?,?,?,?,?,?,?,NULL)',
          version,
          id,
          now,
          action === 'import' ? null : b.parent,
          JSON.stringify(snap.size),
          snap.plan,
          snap.image,
          snap.file,
        ).changes
      )
        return conflict()
      run('UPDATE models SET active=? WHERE id=?', version, id)
      if (turn)
        run(
          'INSERT INTO turns VALUES(?,?)',
          id,
          JSON.stringify({ text: turn.text, reply: turn.reply, references: turn.references }),
        )
    }
    run('UPDATE models SET rev=rev+1,updated=? WHERE id=?', now, id)
    return json({ id, rev: db.prepare('SELECT rev FROM models WHERE id=?').get(id)?.rev })
  })
}
function StringOrNull(value: unknown) {
  return typeof value === 'string' ? value : null
}
