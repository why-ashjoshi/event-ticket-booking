export type Credentials = { email: string, password: string }
type User = { id: number, email: string, role: 'admin' | 'user' }
type Account = { user: User, token: string }

export class AuthError extends Error {
  constructor(readonly status: number, readonly retryAfter = 0) {
    super('Authentication request failed')
  }
}

async function post(action: string, body?: Credentials, token?: string) {
  const headers = new Headers()
  if (body) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', 'Bearer ' + token)
  const response = await fetch('/api/auth/' + action, {
    method: 'POST', headers, body: JSON.stringify(body), credentials: 'same-origin',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    const delay = Number(response.headers.get('Retry-After'))
    throw new AuthError(response.status, Number.isSafeInteger(delay) && delay > 0 ? delay : 0)
  }
  return response
}

function validUser(user: User | undefined) {
  return user && Number.isInteger(user.id) && typeof user.email === 'string' &&
    (user.role === 'user' || user.role === 'admin')
}

export async function registerAccount(input: Credentials) {
  const { user } = await (await post('register', input)).json()
  if (!validUser(user)) throw new AuthError(502)
  return user.email as string
}

// Serialize cookie rotation across tabs. Each successful refresh replaces the previous cookie.
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request('eventmaxx-auth', task) : task()
}

export function createSession() {
  let account: Account | null | undefined
  let channel: BroadcastChannel | undefined
  let pending: Promise<void> | undefined
  let generation = 0
  const listeners = new Set<() => void>()

  function publish(value: Account | null) {
    account = value
    listeners.forEach(notify => notify())
  }

  async function identify(action: 'refresh' | 'login', version: number, input?: Credentials) {
    if (version !== generation) return
    const next: Account = await (await post(action, input)).json()
    if (!validUser(next?.user) || !next.token || typeof next.token !== 'string') throw new AuthError(502)
    if (version === generation) publish(next)
  }

  function refresh() {
    if (pending) return pending
    const version = generation
    pending = exclusive(() => identify('refresh', version))
      .catch(() => {
        if (version === generation) publish(null)
      })
      .finally(() => { pending = undefined })
    return pending
  }

  function connect() {
    if (typeof window.BroadcastChannel === 'function') {
      channel = new BroadcastChannel('eventmaxx-session')
      channel.onmessage = ({ data }) => {
        if (data !== 'logout' && data !== 'login') return
        generation++
        publish(null)
        if (data === 'login') void (pending ?? Promise.resolve()).then(refresh)
      }
    }
    if (account === undefined) void refresh()
    return () => channel?.close()
  }

  async function login(input: Credentials) {
    const version = ++generation
    await exclusive(() => identify('login', version, input))
    if (version === generation) channel?.postMessage('login')
  }

  async function logout() {
    const version = ++generation
    await exclusive(async () => {
      if (version !== generation) return
      await post('logout', undefined, account?.token)
      if (version === generation) {
        publish(null)
        channel?.postMessage('logout')
      }
    })
  }

  // Accept only local, non-auth endpoints. Never replay a request under another account.
  async function request(path: string, options: RequestInit = {}) {
    const url = new URL(path, location.origin)
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/') ||
        /^\/api\/auth(?:\/|$)/i.test(url.pathname)) throw Error('Invalid API path')
    const version = generation
    const current = account
    if (!current) throw new AuthError(401)
    function send(token: string) {
      const headers = new Headers(options.headers)
      headers.set('Authorization', 'Bearer ' + token)
      return fetch(url.pathname + url.search, { ...options, headers })
    }
    const response = await send(current.token)
    if (response.status !== 401 || version !== generation) return response
    if (current === account) await refresh()
    if (version !== generation || account?.user.id !== current.user.id) return response
    return send(account.token)
  }

  return {
    connect, login, logout, request,
    snapshot: () => account ? account.user : account,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => { listeners.delete(notify) }
    },
  }
}

export type Session = ReturnType<typeof createSession>
