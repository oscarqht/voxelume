// Run after npm run build. Accelerate only provider deadlines in this isolated process.
import test from 'node:test'
import assert from 'node:assert/strict'
import { ClientRequest, createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { listen, preview } from './site.mjs'
import { compile } from '../src/generation.ts'
import { decode } from '../src/schematic.ts'

test('large build survives the old cutoff; idle and total deadlines still abort once', async t => {
  const minute = 100
  const plan = { size: [160, 75, 160], ops: [['shell', 'stone', 0, 0, 0, 159, 74, 159]] }
  let calls = 0
  const provider = createServer(async (req, res) => {
    req.resume()
    const attempt = ++calls
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.flushHeaders()
    if (attempt === 2) return
    const delta = content => res.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
    delta('{')
    for (let i = 0; i < (attempt === 1 ? 4 : 9); i++) {
      await wait(4 * minute)
      if (res.destroyed) return
      delta(' ')
    }
    delta(JSON.stringify(plan).slice(1))
    res.end('data: [DONE]\n\n')
  })
  const endpoint = await listen(provider) + '/v1'
  process.env.VOXELUME_API_ENDPOINT = process.env.VOXELUME_PRIVATE_ENDPOINT = endpoint
  process.env.VOXELUME_API_KEY = 'test-only'
  const site = await preview()
  t.after(async () => {
    await site.close()
    await provider[Symbol.asyncDispose]()
  })
  const scale = ms => ms >= 240_000 ? ms / 60_000 * minute : ms
  const timeout = AbortSignal.timeout
  t.mock.method(AbortSignal, 'timeout', ms => timeout(scale(ms)))
  const socketTimeout = ClientRequest.prototype.setTimeout
  t.mock.method(ClientRequest.prototype, 'setTimeout', function (ms, callback) {
    return socketTimeout.call(this, scale(ms), callback)
  })
  async function generate() {
    const response = await fetch(site.url + '/api/generate', {
      method: 'POST', headers: { Accept: 'application/x-ndjson', 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Large stone hall' }] }),
    })
    return (await response.text()).trim().split('\n').map(line => JSON.parse(line)).at(-1)
  }
  const result = await generate()
  assert.ifError(result.error)
  const build = await compile(JSON.parse(result.content))
  assert.equal((await decode(build.file)).count, 160 * 75 * 160 - 158 * 73 * 158)
  assert.match((await generate()).error, /inactive for 10 minutes/)
  assert.match((await generate()).error, /30-minute/)
  assert.equal(calls, 3)
})
