import next from 'next'
import { createServer } from 'node:http'
import { once } from 'node:events'

export async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `http://127.0.0.1:${server.address().port}`
}

export async function preview() {
  const app = next({ dev: false })
  await app.prepare()
  const server = createServer(app.getRequestHandler())
  const url = await listen(server)
  return {
    url,
    async close() {
      await server[Symbol.asyncDispose]()
      await app.close()
    },
  }
}
