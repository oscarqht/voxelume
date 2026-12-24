import { generateResponse } from './provider.ts'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && URL.parse(origin)?.host !== request.headers.get('host'))
    return Response.json({ error: 'Use the same origin as the Voxelume server.' }, {
      status: 403, headers: { 'Cache-Control': 'no-store' },
    })
  return generateResponse(request)
}
