import { mkdtempSync, realpathSync, rmdirSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'

const dir = process.env.VOXELUME_BUILD_DIR
if (!dir || !isAbsolute(dir)) throw new Error('Set VOXELUME_BUILD_DIR to an absolute persistent directory')
const target = realpathSync(dir)
const path = relative(process.cwd(), target)
if (path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)) {
  throw new Error('VOXELUME_BUILD_DIR must be outside the release checkout')
}
// Exercise the same directory creation and removal used by saved versions.
rmdirSync(mkdtempSync(join(target, '.storage-check-')))
