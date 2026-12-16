import { defineConfig } from 'vite'
import { Readable } from 'node:stream'

// Alpha's gateway can omit CORS headers on errors. Keep the local preview relay
// limited to two operations; never forward browser cookies or follow redirects.
function installRelay(server) {
  server.middlewares.use('/__voxelume/alpha', async (req, res) => {
    if (
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
      req.headers['sec-fetch-site'] !== 'same-origin'
    ) {
      res.writeHead(403).end()
      return
    }
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'GET' && req.url === '/ready') {
      res.writeHead(204, { 'X-Voxelume-Relay': 'alpha' }).end()
      return
    }
    const chat = req.method === 'POST' && req.url === '/chat/completions'
    if (!chat && !(req.method === 'GET' && req.url === '/models')) {
      res.writeHead(404).end()
      return
    }
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    const headers = {}
    if (req.headers.authorization) headers.Authorization = req.headers.authorization
    if (chat) headers['Content-Type'] = 'application/json'
    try {
      const upstream = await fetch(`https://ai.alpha.insea.io/openai/v1${req.url}`, {
        method: req.method,
        headers,
        redirect: 'error',
        signal: controller.signal,
        ...(chat ? { body: req, duplex: 'half' } : {}),
      })
      res.writeHead(upstream.status, {
        'Content-Type': 'application/json',
        'X-Content-Type-Options': 'nosniff',
      })
      if (!upstream.body) return res.end()
      Readable.fromWeb(upstream.body)
        .on('error', () => res.destroy())
        .pipe(res)
    } catch {
      if (!res.destroyed) res.writeHead(502).end()
    }
  })
}

export default defineConfig({
  plugins: [
    {
      name: 'local-alpha-preview',
      configureServer: installRelay,
      configurePreviewServer: installRelay,
    },
  ],
})
