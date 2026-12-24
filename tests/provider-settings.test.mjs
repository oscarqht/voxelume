import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolveProvider } from '../app/api/generate/settings.ts'
import { POST as readiness } from '../app/api/generate/readiness/route.ts'
import { POST as generate } from '../app/api/generate/route.ts'

const request = input => new Request('http://localhost/api/generate', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
})

test('provider readiness, precedence, endpoint policy and redirect handling', async t => {
  const env = ['VOXELUME_API_ENDPOINT', 'VOXELUME_API_KEY', 'VOXELUME_PRIVATE_ENDPOINT']
  const previous = env.map(name => process.env[name])
  env.forEach(name => delete process.env[name])
  t.after(() => env.forEach((name, i) => previous[i] === undefined ? delete process.env[name] : process.env[name] = previous[i]))
  const calls = []
  const server = createServer((req, res) => {
    calls.push({ path: req.url, auth: req.headers.authorization })
    if (req.url === '/next') return res.end('Redirect followed unexpectedly')
    res.writeHead(307, { Location: '/next' }).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => { server.closeAllConnections(); await server[Symbol.asyncDispose]() })
  const endpoint = `http://127.0.0.1:${server.address().port}/v1`
  const messages = [{ role: 'user', content: 'Build an arch' }]
  assert.match((await resolveProvider({})).error, /Add an API key/)
  process.env.VOXELUME_API_KEY = 'fixture-server'
  const defaults = await resolveProvider({})
  assert.equal(defaults.url?.href, 'https://api.openai.com/v1/chat/completions')
  assert.equal(defaults.key, 'fixture-server')
  process.env.VOXELUME_PRIVATE_ENDPOINT = endpoint
  assert.match((await resolveProvider({ endpoint })).error, /custom endpoint/)
  assert.equal((await generate(request({ messages, provider: { endpoint } }))).status, 503)
  assert.deepEqual(calls, [])
  const override = await resolveProvider({ endpoint, key: 'fixture-browser' })
  assert.equal(override.url.href, endpoint + '/chat/completions')
  assert.equal(override.key, 'fixture-browser')
  process.env.VOXELUME_API_ENDPOINT = endpoint
  assert.equal((await resolveProvider({ endpoint: endpoint + '/chat/completions/' })).key, 'fixture-server')
  assert.equal((await resolveProvider({ key: 'fixture-browser' })).key, 'fixture-browser')
  assert.equal((await resolveProvider({ key: 'invalid\nkey' })).status, 400)
  assert.equal((await resolveProvider({ endpoint: 'http://example.com/v1', key: 'fixture-browser' })).status, 400)
  assert.equal((await resolveProvider({ endpoint: 'https://127.0.0.1/v1', key: 'fixture-browser' })).status, 403)
  const ready = await readiness(request({}))
  assert.equal(ready.headers.get('Cache-Control'), 'no-store')
  assert.deepEqual(await ready.json(), { ready: true, message: 'Ready to generate.' })
  const response = await generate(request({ messages, provider: { key: 'fixture-browser' } }))
  assert.equal(response.status, 502)
  assert.match((await response.json()).error, /redirected/)
  assert.deepEqual(calls, [{ path: '/v1/chat/completions', auth: 'Bearer fixture-browser' }])
})
