import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { preview } from './site.mjs'
import { fixtureProvider, until } from './job-provider.mjs'

if (process.argv[2] === 'serve') {
  const site = await preview()
  process.send({ url: site.url })
} else {
  const dir = process.env.VOXELUME_BUILD_DIR = await mkdtemp(join(tmpdir(), 'voxelume-job-restart-'))
  const fixture = await fixtureProvider()
  let server
  const launch = async () => {
    server = fork(new URL(import.meta.url), ['serve'])
    const [message] = await Promise.race([once(server, 'message'), once(server, 'exit').then(() => { throw Error('Test server exited before ready') })])
    return `${message.url}/api/models`
  }
  const crash = async () => {
    if (!server || server.exitCode !== null || server.signalCode !== null) return
    const ended = once(server, 'exit')
    server.kill('SIGKILL')
    await ended
  }
  const post = async (url, body, status) => {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const json = await response.json()
    assert.equal(response.status, status, JSON.stringify(json))
    return json
  }
  try {
    let api = await launch()
    const id = crypto.randomUUID()
    await post(api, { action: 'create', id, name: 'Restart fixture' }, 200)
    const job = await post(`${api}/job`, { action: 'start', id, text: 'Build a sandstone arch', references: [], rev: 1 }, 202)
    await until(() => fixture.calls[0])
    await crash()
    await fixture.calls[0].closed
    api = await launch()
    const state = async () => (await (await fetch(`${api}/job?id=${id}`)).json()).job
    const interrupted = await until(async () => {
      const current = await state()
      return current.status === 'interrupted' && current
    }, 22000)
    assert.equal(interrupted.id, job.id)
    assert.equal(fixture.calls.length, 1)
    const before = await (await fetch(`${api}?id=${id}`)).json()
    assert.equal(before.turns.length, 0)
    assert.equal(before.versions.length, 0)
    console.log('Killed the Next.js process during an open provider response. On restart, the saved job became interrupted without a new provider call.')
    const retry = await post(`${api}/job`, { action: 'retry', id, rev: 1, job: job.id }, 202)
    const call = await until(() => fixture.calls[1])
    call.finish()
    await until(async () => (await state()).status === 'completed')
    const after = await (await fetch(`${api}?id=${id}`)).json()
    assert.equal(after.active, retry.id)
    assert.equal(after.turns.length, 1)
    assert.equal(after.versions.length, 1)
    assert.equal(fixture.calls.length, 2)
    console.log('Explicit retry started one new provider call and saved exactly one version and turn.')
  } finally {
    await crash()
    await fixture.close()
    await rm(dir, { force: true, recursive: true })
  }
}
