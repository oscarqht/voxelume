import { createServer } from 'node:http'
import { once } from 'node:events'

export const summary = 'Built a sandstone arch with a copper keystone.'
const foundation = [
  ['fill', 'sandstone', 0, 0, 0, 12, 0, 4],
  ['fill', 'cut_sandstone', 1, 1, 1, 3, 7, 3],
  ['fill', 'cut_sandstone', 9, 1, 1, 11, 7, 3],
]
const top = [['fill', 'cut_sandstone', 3, 7, 1, 9, 8, 3], ['fill', 'copper_block', 6, 9, 2, 6, 9, 2]]
export async function fixtureProvider(beforeResponse) {
  const calls = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const { messages } = JSON.parse(Buffer.concat(chunks).toString())
    const text = messages.at(-1).content[0].text
    const instruction = messages[0].content
    const sendJSON = content => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }],
    }))
    const size = [13, 10, 5]
    const call = { text, instruction, path: req.url, auth: req.headers.authorization }
    calls.push(call)
    if (beforeResponse) await beforeResponse(call)
    if (text.includes('outage')) { res.writeHead(503).end(); return }
    if (text.includes('multi-stage')) {
      if (instruction.startsWith('Plan a Minecraft')) return sendJSON({ size, design: 'sandstone and copper', sections: ['Foundation', 'Crown'] })
      if (instruction.includes('ONLY section 1')) return sendJSON({ size, section: 1, page: 1, more: false, summary: 'Foundation', ops: foundation })
      if (!calls.some(c => c !== call && c.instruction.includes('ONLY section 2'))) { res.writeHead(503).end(); return }
      return sendJSON({ size, section: 2, page: 1, more: false, summary: 'Crown', ops: top })
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = content => res.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
    const edit = text.startsWith('Current plan:')
    const ops = edit ? [['fill', 'gold_block', 0, 1, 0, 0, 1, 0]] : text.includes('replacement') ? [['fill', 'unlisted_fixture_block', 0, 0, 0, 12, 0, 4], ...foundation.slice(1)] : foundation
    send(`{"size":[13,10,5],"summary":${JSON.stringify(summary)},"ops":[${ops.map(x => JSON.stringify(x)).join(',')}`)
    call.advance = () => send(',' + JSON.stringify(top[0]))
    call.finish = () => {
      send(',' + JSON.stringify(top[1]) + ']}')
      res.end('data: [DONE]\n\n')
    }
    call.closed = new Promise(resolve => res.once('close', resolve))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const endpoint = `http://127.0.0.1:${server.address().port}/v1`
  process.env.VOXELUME_API_ENDPOINT = process.env.VOXELUME_PRIVATE_ENDPOINT = endpoint
  process.env.VOXELUME_API_KEY = 'fixture-only'
  return { calls, endpoint, close: async () => { server.closeAllConnections(); await server[Symbol.asyncDispose]() } }
}
export async function until(fn, timeout = 12000) {
  const expires = Date.now() + timeout
  do {
    const value = await fn()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 75))
  } while (Date.now() < expires)
  throw Error('Timed out waiting for fixture state')
}
