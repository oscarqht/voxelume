import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { read, write } from 'nbtify'
import { compile } from '../src/generation.ts'
import { GET, POST } from '../app/api/models/route.ts'
import { importedPlan, providerContext } from '../src/generator-panel.ts'
const uuid = () => crypto.randomUUID(),
  url = 'http://example.test/api/models'
const get = async (id) => GET(new Request(url + '?id=' + id)).json()
async function post(body, code = 200) {
  const r = await POST(
    new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
  assert.equal(r.status, code, JSON.stringify(await r.clone().json()))
  return r.json()
}
const file = readFileSync('outputs/Cottage.schem')
const plan = await importedPlan(new File([file], 'Cottage.schem'))
const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'red' } })
  .jpeg()
  .toBuffer()
const turn = {
  text: 'Lights',
  reply: 'Done',
  references: ['data:image/jpeg;base64,' + image.toString('base64'), 'data:video/webm;base64,AAAA'],
}
test('Import, version recovery, stale writes, independent copy, shared media, confirmed clear and Project removal', async (t) => {
  const root = (process.env.VOXELUME_BUILD_DIR = mkdtempSync(join(tmpdir(), 'models-')))
  t.after(() => rmSync(root, { recursive: true }))
  const id = uuid(),
    project = uuid(),
    original = uuid(),
    version = uuid()
  await post({ action: 'project', id: project, name: 'Town' })
  await post({ action: 'renameProject', id: project, rev: 1, name: 'Village' })
  await post({
    action: 'import',
    id,
    version: original,
    name: 'House',
    file: file.toString('base64'),
    image: image.toString('base64'),
  })
  await post({ action: 'move', id, rev: 2, project })
  const save = {
    action: 'save',
    id,
    version,
    parent: original,
    plan,
    turn,
    image: image.toString('base64'),
    rev: 3,
  }
  await post(save)
  await post({ ...save, version: uuid() }, 409)
  assert.deepEqual((await get(id)).turns, [turn])
  assert.equal((await get(id)).active, version)
  await post({ action: 'restore', id, rev: 4, version: original })
  const copy = await post({ action: 'duplicate', id, rev: 5, version, name: 'Copy' })
  assert.deepEqual((await get(copy.id)).turns, [])
  await post({ action: 'clear', id, rev: 5 }, 400)
  await post({ action: 'clear', id, rev: 5, confirm: true })
  const result = await get(id)
  assert.equal(result.versions.length, 2)
  assert.equal(result.active, original)
  assert.equal(result.project, project)
  assert.deepEqual(result.turns, [])
  assert.deepEqual(Buffer.from(await GET(new Request(url + '?part=file&id=' + original)).arrayBuffer()), file)
  await post({ action: 'deleteProject', id: project, rev: 2, confirm: true })
  assert.equal((await get(id)).project, null)
  await post({ action: 'delete', id, rev: 7 }, 400)
  await post({ action: 'delete', id, rev: 7, confirm: true })
  assert.equal((await get(copy.id)).versions.length, 1)
})
test('Legacy group keeps versions and metadata without fabricating messages', async (t) => {
  const root = (process.env.VOXELUME_BUILD_DIR = mkdtempSync(join(tmpdir(), 'legacy-')))
  t.after(() => rmSync(root, { recursive: true }))
  const group = uuid()
  let parent = null
  for (const created of [1, 2, 3]) {
    const id = uuid(),
      dir = join(root, id)
    mkdirSync(dir)
    for (const [name, data] of Object.entries({
      'meta.json': JSON.stringify({
        id,
        parent,
        group,
        created,
        stage: created === 2 ? 'Intermediate' : 'Completed',
        size: plan.size,
        name: 'Old',
      }),
      'build.schem': file,
      'plan.json': JSON.stringify(plan),
      'preview.jpg': image,
    }))
      writeFileSync(join(dir, name), data)
    parent = id
  }
  const m = await get(group)
  assert.equal(m.active, parent)
  assert.equal(m.versions[0].parent, m.versions[1].id)
  assert.equal(m.versions.length, 2)
  assert.deepEqual(m.turns, [])
  assert.deepEqual(m.plan, plan)
  assert.equal((await get(group)).versions.length, 2)
})
test('Provider limits do not trim storage', async () => {
  const history = Array(100).fill(turn)
  assert.equal(providerContext(history, []).length, 10)
  assert.equal(history.length, 100)
  assert.equal(history[0].references.length, 2)
})

test('editable imports retain named inventory stacks and protect unknown container tags', async () => {
  const bytes = readFileSync('outputs/Trail-Supplies.schem')
  const stock = (await importedPlan(new File([bytes], 'a.schem'))).inventories
  assert.equal(stock[0].items[0].name, 'Rations')
  assert.equal(stock[1].items[1].slot, 26)
  const root = await read(bytes)
  const s = root.data.Schematic ?? root.data
  s.Blocks.BlockEntities[0].Data.Lock = 'keep'
  const locked = await importedPlan(new File([await write(root)], 'locked.schem'))
  assert.ok(locked.preserved)
  await assert.rejects(compile({size:locked.size,ops:[['fill','air',0,0,0,0,0,0]]},locked), /Protected imported block/)
  const rebuilt = await compile(JSON.parse(JSON.stringify(locked)))
  const copy = (await read(new Uint8Array(await rebuilt.file.arrayBuffer()))).data.Schematic
  assert.deepEqual(copy.Blocks.BlockEntities,s.Blocks.BlockEntities)
})

test('editable imports preserve lectern pages and both faces of a waxed sign', async () => {
  const book = {title:'Directory',author:'Builder',pages:['Hall','Garden']}
  const {file} = await compile({size:[2,1,1],ops:[['fill','lectern',0,0,0,0,0,0],['fill','oak_sign',1,0,0,1,0,0]],
    entities:[{pos:[0,0,0],book,page:1},{pos:[1,0,0],front:['','Entry'],back:['Exit'],waxed:true}]})
  const [desk, sign] = (await importedPlan(file)).entities
  assert.deepEqual(desk.book,book)
  assert.equal(desk.page,1)
  assert.equal(sign.front[1],'Entry')
  assert.equal(sign.back[0],'Exit')
  assert.equal(sign.waxed,true)
})

test('Group moves check all revisions before changing Project membership', async (t) => {
  const root = (process.env.VOXELUME_BUILD_DIR = mkdtempSync(join(tmpdir(), 'moves-')))
  t.after(() => rmSync(root, { recursive: true }))
  const project = uuid()
  await post({ action: 'project', id: project, name: 'Town' })
  const items = [uuid(), uuid()].map((id) => ({ id, rev: 1 }))
  for (const { id } of items) await post({ action: 'create', id, name: 'Tower' })
  const move = { action: 'moveMany', project, items }
  await post({ ...move, items: [items[0], { ...items[1], rev: 2 }] }, 409)
  await post({ ...move, items: [items[0], items[0]] }, 400)
  assert.equal((await get(items[0].id)).project, null)
  await post(move)
  for (const { id } of items) assert.equal((await get(id)).project, project)
  await post({ ...move, project: null, items: [{ id: items[0].id, rev: 2 }] })
  assert.equal((await get(items[0].id)).project, null)
  assert.equal((await get(items[1].id)).project, project)
})

test('Model covers survive saves and restores without changing version images or edit revisions', async (t) => {
  const root = (process.env.VOXELUME_BUILD_DIR = mkdtempSync(join(tmpdir(), 'covers-')))
  t.after(() => rmSync(root, { recursive: true }))
  const id = uuid(), original = uuid(), version = uuid()
  const bytes = async (key, part) => Buffer.from(await GET(new Request(`${url}?id=${key}&part=${part}`)).arrayBuffer())
  const card = async () => (await get('')).models[0]
  const red = image.toString('base64')
  const blue = (await sharp({ create: { width: 64, height: 32, channels: 3, background: 'blue' } }).jpeg().toBuffer()).toString('base64')
  await post({ action: 'create', id, name: 'House' })
  const cover = { action: 'cover', id, version: original, rev: 2, image: blue }
  await post({ ...cover, rev: 1 }, 409)
  await post({ action: 'save', id, version: original, parent: null, rev: 1, plan, image: red })
  assert.equal((await card()).cover, null)
  const preview = await bytes(original, 'image')
  const first = await post(cover)
  const saved = await bytes(id, 'cover')
  assert.notDeepEqual(saved, preview)
  assert.equal((await card()).cover, first.cover)
  await post({ ...cover, image: 'broken' }, 400)
  assert.deepEqual(await bytes(id, 'cover'), saved)
  await post({ action: 'save', id, version, parent: original, rev: 2, plan, image: blue })
  await post({ ...cover, rev: 3 }, 409)
  assert.deepEqual(await bytes(id, 'cover'), saved)
  await post({ action: 'restore', id, version: original, rev: 3 })
  assert.deepEqual(await bytes(id, 'cover'), saved)
  const replacement = await post({ ...cover, rev: 4, image: red })
  assert.notEqual(first.cover, replacement.cover)
  assert.equal((await card()).cover, replacement.cover)
  assert.deepEqual(await bytes(id, 'cover'), preview)
  assert.deepEqual(await bytes(original, 'image'), preview)
  assert.deepEqual(await bytes(version, 'image'), saved)
  assert.equal((await get(id)).versions.length, 2)
})
