import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { zipSync } from 'fflate'
import sharp from 'sharp'
import { GET, PUT, POST } from '../app/api/models/route.ts'

const settings = {
  minutes: 0, elevation: -64, angle: 360, exposure: 170, background: '#39414c',
  clouds: true, cloudShade: false, haze: false, reflections: true, shadows: false, ao: false, bloom: true,
}

test('Appearance validation, atomic ZIP replacement, revision isolation and cascading cleanup', async t => {
  const root = process.env.VOXELUME_BUILD_DIR = mkdtempSync(join(tmpdir(), 'render-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const id = crypto.randomUUID()
  const url = `http://example.test/api/models?id=${id}&part=appearance`
  const read = () => GET(new Request(url))
  const post = body => POST(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, ...body }) }))
  function update(values, name, body) {
    const headers = new Headers({ 'X-Settings': JSON.stringify(values) })
    if (name !== undefined) headers.set('X-Pack', name)
    if (body) headers.set('content-length', String(body.length))
    return PUT(new Request(url, { method: 'PUT', headers, body }))
  }
  assert.equal((await update(settings)).status, 404)
  const create = { action: 'create', name: 'Example' }
  assert.equal((await post(create)).status, 200)
  assert.equal(read().headers.get('X-Settings'), 'null')
  const png = await sharp({create:{width:16,height:16,channels:3,background:'blue'}}).png().toBuffer()
  const zip = zipSync({ 'assets/minecraft/textures/block/stone.png': png })
  assert.equal((await update(settings, 'First.zip', zip)).status, 200)
  for (const patch of [{minutes:1440},{ao:1},{angle:1.5},{exposure:29},{background:'invalid'},{extra:1}]) {
    assert.equal((await update({...settings,...patch}, '')).status, 400)
  }
  for (const body of [png,zipSync({'other.png':png}),zipSync({'assets/minecraft/textures/block/stone.png':new Uint8Array(100)})]) {
    assert.equal((await update({...settings,minutes:700}, 'Bad.zip', body)).status, 400)
  }
  assert.deepEqual(JSON.parse(read().headers.get('X-Settings')), settings)
  assert.equal(read().headers.get('X-Pack'), 'First.zip')
  assert.equal((await update(settings, 'Second.zip', zip)).status, 200)
  assert.equal((await update({...settings,minutes:42})).status, 200)
  assert.equal(read().headers.get('X-Pack'), 'Second.zip')
  assert.deepEqual(new Uint8Array(await read().arrayBuffer()), zip)
  assert.equal((await post({action:'delete',rev:1,confirm:true})).status, 200)
  assert.equal((await post(create)).status, 200)
  assert.equal(read().headers.get('X-Settings'), 'null')
  assert.equal((await read().arrayBuffer()).byteLength, 0)
})
