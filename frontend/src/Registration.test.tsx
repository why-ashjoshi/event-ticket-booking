import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'

const register = vi.fn<typeof fetch>()
beforeEach(() => {
  register.mockReset()
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/health') return Response.json({ status: 'ok' })
    if (url === '/api/auth/refresh') return new Response(null, { status: 401 })
    if (url === '/api/auth/register') return register(url, init)
    throw Error('Unexpected request')
  })
  render(<MemoryRouter initialEntries={['/register']}><App /></MemoryRouter>)
})

async function submit(email = 'Sam@example.com', password = ' pass ', confirm = password) {
  const input = await screen.findByLabelText('Email address')
  for (const [field, value] of [
    [input, email], [screen.getByLabelText('Password'), password],
    [screen.getByLabelText('Confirm password'), confirm],
  ] as const) fireEvent.change(field, { target: { value } })
  await userEvent.click(screen.getByRole('button', { name: 'Create account' }))
}

it('sends only credentials and offers sign-in with the registered email and a blank password', async () => {
  register.mockResolvedValue(Response.json({ user: { id: 5, email: 'sam@example.com', role: 'user' } }, { status: 201 }))
  await submit()
  expect(await screen.findByText(/account created/i)).toBeVisible()
  expect(register).toHaveBeenCalledTimes(1)
  const [path, options] = register.mock.calls[0]
  expect(path).toBe('/api/auth/register')
  expect(options?.method).toBe('POST')
  expect(JSON.parse(String(options?.body))).toEqual({ email: 'sam@example.com', password: ' pass ' })
  expect(screen.getByLabelText('Email address')).toHaveValue('sam@example.com')
  expect(screen.getByLabelText('Password')).toHaveValue('')
  expect(screen.queryByLabelText('Confirm password')).toBeNull()
})

it('catches invalid email and empty passwords before contacting the server', async () => {
  await submit('sam@', '   ')
  expect(await screen.findByText(/valid email/i)).toBeVisible()
  expect(screen.getByText(/enter a password/i)).toBeVisible()
  expect(register).not.toHaveBeenCalled()
})

it('checks that passwords match and allows revealing just one password', async () => {
  await submit('sam@example.com', 'one', 'two')
  expect(await screen.findByText(/passwords do not match/i)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Show password' }))
  expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text')
  expect(screen.getByLabelText('Confirm password')).toHaveAttribute('type', 'password')
  expect(register).not.toHaveBeenCalled()
})

it('keeps the form usable for an already registered email', async () => {
  register.mockResolvedValue(Response.json({ error: 'This email is already registered.' }, { status: 409 }))
  await submit()
  expect(await screen.findByText(/already registered/i)).toBeVisible()
  expect(screen.getByRole('link', { name: 'Sign in' })).toBeVisible()
  expect(screen.getByLabelText('Email address')).toHaveValue('Sam@example.com')
})

it('disables submission while the request is pending', async () => {
  register.mockImplementation(() => new Promise(() => {}))
  await submit()
  expect(await screen.findByRole('button', { name: /creating/i })).toBeDisabled()
  expect(register).toHaveBeenCalledTimes(1)
})
