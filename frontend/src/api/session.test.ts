import { expect, it, vi } from 'vitest'
import { createSession } from './session'

const data = { token: 'old', user: { id: 1, email: 'test@example.com', role: 'user' } }
it('shares refresh across simultaneous 401s and retries each request just once', async () => {
  const refresh = vi.fn(() => Response.json({ ...data, token: 'fresh' }))
  const tokens: (string | null)[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/auth/login') return Response.json(data)
    if (url === '/api/auth/refresh') return refresh()
    const token = new Headers(init.headers).get('Authorization')
    tokens.push(token)
    return new Response(null, { status: token === 'Bearer fresh' && url === '/api/events' ? 200 : 401 })
  })
  const auth = createSession()
  await auth.login({ email: data.user.email, password: 'example' })
  const responses = await Promise.all([auth.request('/api/events'), auth.request('/api/bookings')])
  expect(responses.map(r => r.status)).toEqual([200, 401])
  expect(refresh).toHaveBeenCalledOnce()
  expect(tokens).toEqual(['Bearer old', 'Bearer old', 'Bearer fresh', 'Bearer fresh'])
})

it('never retries a forbidden response or sends a token outside the app API', async () => {
  const send = vi.fn(async (url: string) => url === '/api/auth/login' ? Response.json(data) : new Response(null, { status: 403 }))
  vi.stubGlobal('fetch', send)
  const auth = createSession()
  await auth.login({ email: data.user.email, password: 'example' })
  expect((await auth.request('/api/events')).status).toBe(403)
  await expect(auth.request('https://example.org')).rejects.toThrow()
  await expect(auth.request('/api/auth/login')).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(2)
})

it('ends the session when the cookie expires', async () => {
  vi.stubGlobal('fetch', async (url: string) => url === '/api/auth/login'
    ? Response.json(data) : new Response(null, { status: 401 }))
  const auth = createSession()
  await auth.login({ email: data.user.email, password: 'example' })
  expect((await auth.request('/api/events')).status).toBe(401)
  expect(auth.snapshot()).toBeNull()
})
