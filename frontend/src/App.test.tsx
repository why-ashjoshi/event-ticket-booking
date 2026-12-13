import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'

function LocationProbe() {
  const { pathname, state } = useLocation()
  return <div data-testid="location">{pathname} {state?.from}</div>
}

function visit(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <LocationProbe />
    </MemoryRouter>,
  )
}

const get = vi.fn<typeof fetch>()

beforeEach(() => {
  get.mockReset().mockImplementation(async () => Response.json({ status: 'ok' }))
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => url === '/api/auth/refresh'
    ? Promise.resolve(new Response(null, { status: 401 })) : get(url, init))
})

describe('Guest navigation', () => {
  it.each(['/events?venue=Pune', '/bookings', '/waitlist', '/admin/events/new', '/admin/analytics'])(
    'takes a guest at %s to sign-in and remembers their destination',
    async (path) => {
      visit(path)
      expect(await screen.findByRole('button', { name: 'Sign in' })).toBeVisible()
      expect(screen.getByTestId('location').textContent).toBe('/login ' + path)
      expect(screen.getByLabelText('Email address')).toBeVisible()
      expect(await screen.findByText(/API connected/i)).toBeVisible()
      expect(get).toHaveBeenCalledTimes(1)
    },
  )

  it('provides a way back from unknown links without redirecting every URL to login', async () => {
    const user = userEvent.setup()
    visit('/no-such-page')
    expect(await screen.findByRole('heading', { name: /page not found/i })).toBeVisible()
    await user.click(screen.getByRole('link', { name: /back to home/i }))
    expect(screen.getByTestId('location')).toHaveTextContent('/login')
    expect(await screen.findByText(/API connected/i)).toBeVisible()
  })
})

describe('Booking service connection', () => {
  it('checks the same-origin health endpoint and links to the proxied Swagger UI', async () => {
    visit('/')
    expect(await screen.findByText(/API connected/i)).toBeVisible()
    expect(get).toHaveBeenCalledWith('/api/health', expect.objectContaining({ cache: 'no-store' }))
    expect(screen.getByRole('link', { name: /API docs/i })).toHaveAttribute('href', '/api-docs')
  })

  it('confirms a successful manual recheck even if the API was already connected', async () => {
    const user = userEvent.setup()
    visit('/login')
    await screen.findByText('API connected')
    await user.click(screen.getByRole('button', { name: 'Check connection' }))
    expect(await screen.findByText(/connection verified at/i)).toBeVisible()
    expect(get).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['network failure', async () => { throw new TypeError('private diagnostic') }],
    ['unhealthy service', async () => Response.json({ status: 'ok' }, { status: 503 })],
    ['wrong payload', async () => Response.json({ status: 'unhealthy' })],
    ['HTML fallback', async () => new Response('<html>Not the API</html>')],
  ] as const)('shows an actionable error for %s and recovers on retry', async (_, fail) => {
    const user = userEvent.setup()
    get.mockImplementationOnce(fail)
    visit('/login')
    expect(await screen.findByText(/API unavailable/i)).toBeVisible()
    expect(screen.queryByRole('link', { name: /API docs/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/private diagnostic/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /retry/i }))
    expect(await screen.findByText(/API connected/i)).toBeVisible()
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('prevents overlapping connection checks', async () => {
    get.mockImplementationOnce(() => new Promise<Response>(() => {}))
    visit('/login')
    expect(screen.getByRole('status')).toHaveTextContent(/checking/i)
    expect(screen.getByRole('button', { name: /checking/i })).toBeDisabled()
  })
})
