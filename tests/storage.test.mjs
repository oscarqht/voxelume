import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

test('production requires external storage across releases', t => {
  const base = mkdtempSync(join(tmpdir(), 'voxelume-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const storage = join(base, 'storage')
  mkdirSync(storage)
  for (const release of ['first', 'second']) {
    const cwd = join(base, release)
    mkdirSync(join(cwd, 'builds'), { recursive: true })
    const alias = join(base, release + '-alias')
    symlinkSync(cwd, alias, 'dir')
    const check = dir => spawnSync(process.execPath, [resolve('scripts/check-storage.mjs')], {
      cwd, env: { ...process.env, VOXELUME_BUILD_DIR: dir }, encoding: 'utf8',
    })
    for (const dir of [undefined, 'builds', cwd, alias, join(cwd, 'builds'), join(base, 'missing')]) {
      assert.equal(check(dir).status, 1, String(dir))
    }
    const result = check(storage)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(readdirSync(storage), [])
  }
})
