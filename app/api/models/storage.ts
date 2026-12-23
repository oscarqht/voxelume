import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const valid = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s)
export const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })

// Keep the catalogue, active pointer, snapshot and corresponding turn in one commit.
export function transaction(work: (db: DatabaseSync) => Response) {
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
      CREATE TABLE IF NOT EXISTS migrated(id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS model_jobs(
        model TEXT PRIMARY KEY REFERENCES models ON DELETE CASCADE,
        id TEXT NOT NULL UNIQUE, rev INTEGER NOT NULL, parent TEXT, status TEXT NOT NULL,
        started INTEGER NOT NULL, lease INTEGER NOT NULL, seq INTEGER NOT NULL DEFAULT 0,
        input TEXT, text TEXT NOT NULL, activity TEXT, preview TEXT, preview_seq INTEGER NOT NULL DEFAULT 0,
        checkpoint TEXT, candidate TEXT, choices TEXT, replacement TEXT, selected TEXT, message TEXT
      );
      CREATE INDEX IF NOT EXISTS job_lease ON model_jobs(status,lease);`)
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

