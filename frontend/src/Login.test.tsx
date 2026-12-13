import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { expect, it, vi } from 'vitest'
import { App } from './App'

const session = { token: 'private-access', user: { id: 4, email: 'alex@example.com', role: 'user' } }
function Path() {
  const { pathname, search, hash } = useLocation()
  return <span data-testid="path">{pathname + search + hash}</span>
}
function setup(path: string, restore = () => new Response(null, { status: 401 })) {
  const refresh = vi.fn(restore)
  const login = vi.fn(() => Response.json(session))
  const logout = vi.fn(() => new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/api/events')) return Response.json({
      events: [], pagination: { page: 1, total: 0, totalPages: 0 },
    })
    switch (url) {
      case '/api/health': return Response.json({ status: 'ok' })
      case '/api/auth/login': return login()
      case '/api/auth/logout': return logout()
      case '/api/auth/refresh': return refresh()
      default: throw Error('Unexpected request')
    }
  }))
  render(<StrictMode><MemoryRouter initialEntries={[path]}><App /><Path /></MemoryRouter></StrictMode>)
  return { refresh, login, logout }
}

async function signIn() {
  const email = await screen.findByLabelText('Email address')
  fireEvent.change(email, { target: { value: session.user.email } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'example-only' } })
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

it('returns to the original destination, keeps tokens in memory, and signs out', async () => {
  const { logout } = setup('/events?venue=Pune#today')
  await signIn()
  expect(await screen.findByText(session.user.email)).toBeVisible()
  expect(screen.getByTestId('path')).toHaveTextContent('/events?venue=Pune#today')
  expect(JSON.stringify([localStorage, sessionStorage])).not.toContain(session.token)
  await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  expect(logout).toHaveBeenCalledOnce()
  expect(await screen.findByLabelText('Email address')).toBeVisible()
})

it('restores once under StrictMode and blocks ordinary users from admin pages', async () => {
  const { refresh } = setup('/admin/events', () => Response.json(session))
  expect(await screen.findByText(/admin access required/i)).toBeVisible()
  expect(refresh).toHaveBeenCalledOnce()
})

it('restores admins directly to their requested page', async () => {
  setup('/admin/events', () => Response.json({ ...session, user: { ...session.user, role: 'admin' } }))
  expect(await screen.findByRole('heading', { name: 'Manage events' })).toBeVisible()
})

it('handles invalid credentials and rate limits without showing diagnostics', async () => {
  const { login } = setup('/login')
  login.mockReturnValueOnce(new Response('private diagnostic', { status: 401 }))
    .mockReturnValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '17' } }))
  await signIn()
  expect(await screen.findByText(/invalid email or password/i)).toBeVisible()
  expect(screen.queryByText(/private diagnostic/)).toBeNull()
  await signIn()
  expect(await screen.findByText(/17 seconds/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled()
})

it('distinguishes a rejected browser request from an offline API', async () => {
  const { login } = setup('/login')
  login.mockReturnValueOnce(new Response(null, { status: 403 }))
  await signIn()
  expect(await screen.findByRole('alert')).toHaveTextContent(/request was blocked/i)
  expect(screen.getByLabelText('Email address')).toHaveValue(session.user.email)
})

it('allows a failed sign-out to be retried', async () => {
  const { logout } = setup('/', () => Response.json(session))
  logout.mockReturnValueOnce(new Response(null, { status: 503 }))
  await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/try again/i)
  await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent('/login'))
})
