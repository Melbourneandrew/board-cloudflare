// Browsers reuse HTTP Basic credentials for the inspector and its same-origin API.
export type AccessEnv = { BOARD_PASSWORD?: string }

export async function access(request: Request, env: AccessEnv) {
  if (!env.BOARD_PASSWORD || env.BOARD_PASSWORD.length < 16) return null
  const digest = (text: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  const [given, passwordOnly, legacy] = await Promise.all([
    digest(request.headers.get('authorization') ?? ''),
    digest('Basic ' + btoa(':' + env.BOARD_PASSWORD)),
    digest('Basic ' + btoa('board:' + env.BOARD_PASSWORD)),
  ])
  if (!crypto.subtle.timingSafeEqual(given, passwordOnly) && !crypto.subtle.timingSafeEqual(given, legacy)) return null
  return { id: 'instance:user:owner', kind: 'person' as const, handle: 'owner' }
}

export function challenge() {
  return new Response('Board sign-in required', { status: 401, headers: {
    'www-authenticate': 'Basic realm="Board", charset="UTF-8"', 'cache-control': 'no-store',
  } })
}
