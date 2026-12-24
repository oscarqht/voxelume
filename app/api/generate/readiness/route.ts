import { resolveProvider } from '../settings.ts'

export const runtime = 'nodejs'
const result = (ready: boolean, message: string, status = 200) =>
  Response.json({ ready, message }, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && URL.parse(origin)?.host !== request.headers.get('host'))
    return result(false, 'Use the same origin as the Voxelume server.', 403)
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json' || !request.body)
    return result(false, 'Expected JSON.', 415)
  const chunks: Uint8Array[] = []
  let size = 0, input: unknown
  try {
    for await (const chunk of request.body) {
      size += chunk.byteLength
      if (size > 16 * 1024) return result(false, 'Invalid AI provider settings.', 413)
      chunks.push(chunk)
    }
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return result(false, 'Invalid AI provider settings.', 400)
  }
  const provider = await resolveProvider(input)
  return 'error' in provider ? result(false, provider.error) : result(true, 'Ready to generate.')
}
