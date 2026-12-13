import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { App } from '../App'

const gig = {
  id: 8, eventCode: 'POP', name: 'Pixel Pop', venue: 'Pune Arena', category: 'Music',
  startsAt: '2099-02-01T18:00:00Z', ticketPrice: 49.95, seatsAvailable: 3,
}
const booking = {
  id: 42, eventId: 8, bookingReference: 'BK-7K9M-P4RX-2W6H', status: 'confirmed',
  tickets: 3, ticketPrice: 49.95, totalPrice: 149.85, bookedAt: '2026-10-01T09:00:00Z',
  canCancel: true, redeemedTickets: [], event: gig,
}
const pagination = { page: 1, limit: 12, total: 1, totalPages: 1 }
const events = vi.fn(() => Response.json({ events: [gig], pagination }))
const history = vi.fn(() => Response.json({ bookings: [booking], pagination }))
const write = vi.fn<typeof fetch>()
const reads: URL[] = []
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }))
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
function Location() {
  return <span data-testid="location">{useLocation().search}</span>
}
function visit(path = '/events') {
  render(<MemoryRouter initialEntries={[path]}><App /><Location /></MemoryRouter>)
}

beforeEach(() => {
  events.mockReset()
  history.mockReset()
  write.mockReset()
  reads.length = 0
  vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
    if (path === '/api/health') return Response.json({ status: 'ok' })
    if (path === '/api/auth/refresh') return Response.json({ token: 'access', user: { id: 2, role: 'user', email: 'a@b.co' } })
    if (new Headers(options.headers).get('Authorization') !== 'Bearer access') throw Error('Missing authorization')
    if (options.method === 'POST') return write(path, options)
    const url = new URL(path, location.origin)
    reads.push(url)
    if (url.pathname === '/api/bookings/me') return history()
    if (['/api/events', '/api/events/search'].includes(url.pathname)) return events()
    throw Error('Unexpected path')
  })
})

it('displays prices, venue, availability, and blocks sold-out, queued and started events', async () => {
  events.mockReturnValueOnce(Response.json({ pagination, events: [
    gig, { ...gig, id: 9, name: 'Open mic', ticketPrice: 0, seatsAvailable: 0 },
    { ...gig, id: 10, name: 'Queued', waitlistOnly: true },
    { ...gig, id: 11, name: 'Finished', startsAt: '2020-01-01T00:00:00Z' },
  ] }))
  visit()
  expect(await screen.findByText('Pixel Pop')).toBeVisible()
  expect(screen.getByText('Free')).toBeVisible()
  expect(screen.getByText(/3 seats left/i)).toBeVisible()
  for (const label of ['Sold out', 'Waitlist only', 'Started']) {
    const card = screen.getByText(label).closest('article')!
    expect(within(card).getByRole('button', { name: 'Book' })).toBeDisabled()
  }
  expect(screen.getByRole('link', { name: /my bookings/i })).toBeVisible()
})

it('combines all seven filters, inclusive local days, sorting and pagination in the URL', async () => {
  events.mockImplementation(() => Response.json({ events: [gig], pagination: { ...pagination, total: 15, totalPages: 2 } }))
  visit('/events?name=Pop')
  await screen.findByText('Pixel Pop')
  await click(/^filters/i)
  change('Venue', 'Pune')
  change('Category', 'Music')
  change('From date', '2099-01-31')
  change('To date', '2099-02-01')
  change('Min price (₹)', '0')
  change('Max price (₹)', '50')
  await click('Apply filters')
  change('Sort by', 'ticketPrice:desc')
  await click('Next')
  await waitFor(() => expect(reads.at(-1)?.searchParams.get('page')).toBe('2'))
  expect(reads.at(-1)?.pathname).toBe('/api/events/search')
  expect(Object.fromEntries(reads.at(-1)!.searchParams)).toMatchObject({
    name: 'Pop', venue: 'Pune', category: 'Music', minPrice: '0', maxPrice: '50',
    fromDate: new Date('2099-01-31T00:00:00').toISOString(),
    toDate: new Date('2099-02-01T23:59:59.999').toISOString(),
    sortBy: 'ticketPrice', order: 'desc', page: '2', limit: '12',
  })
  expect(screen.getByTestId('location')).toHaveTextContent('venue=Pune')
  await click('Clear filters')
  await waitFor(() => expect(reads.at(-1)?.searchParams.has('venue')).toBe(false))
  expect(screen.getByLabelText('Event name')).toHaveValue('')
})

it('rejects inverted date and price ranges before querying', async () => {
  visit()
  await screen.findByText('Pixel Pop')
  await click(/filters/i)
  change('From date', '2099-02-02')
  change('To date', '2099-02-01')
  await click('Apply filters')
  expect(await screen.findByText(/start date/i)).toBeVisible()
  change('From date', '2099-02-01')
  change('Min price (₹)', '60')
  change('Max price (₹)', '50')
  await click('Apply filters')
  expect(await screen.findByText(/minimum price/i)).toBeVisible()
  expect(events).toHaveBeenCalledTimes(1)
})

it('recovers from an unavailable catalogue and shows an empty result', async () => {
  events.mockReturnValueOnce(new Response('private', { status: 500 }))
    .mockReturnValueOnce(Response.json({ events: [], pagination: { ...pagination, total: 0, totalPages: 0 } }))
  visit()
  await click('Try again')
  expect(await screen.findByText(/no upcoming events/i)).toBeVisible()
  expect(screen.queryByText('private')).toBeNull()
})

it('validates quantity, calculates in paise and uses the same key for a lost response', async () => {
  write.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(Response.json({ booking, seatsAvailable: 0 }))
  visit()
  await click('Book')
  for (const bad of ['0', '-1', '1.5', '4', '']) {
    change('Tickets', bad)
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeDisabled()
  }
  change('Tickets', '3')
  expect(screen.getByText('₹149.85')).toBeVisible()
  await click('Confirm booking')
  await click('Retry booking')
  expect(await screen.findByText(booking.bookingReference)).toBeVisible()
  const keys = write.mock.calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
  expect(keys[0]).toBeTruthy()
  expect(keys[1]).toEqual(keys[0])
  expect(write.mock.calls[0][0]).toBe('/api/events/8/book')
  expect(JSON.parse(String(write.mock.calls[0][1]?.body))).toEqual({ tickets: 3 })
  expect(write).toHaveBeenCalledTimes(2)
})

it('submits only once on a double click and refreshes the catalogue after success', async () => {
  events.mockReturnValueOnce(Response.json({ events: [gig], pagination }))
    .mockReturnValue(Response.json({ events: [{ ...gig, seatsAvailable: 0 }], pagination }))
  write.mockResolvedValue(Response.json({ booking, seatsAvailable: 0 }, { status: 201 }))
  visit()
  await click('Book')
  change('Tickets', '3')
  await userEvent.dblClick(screen.getByRole('button', { name: 'Confirm booking' }))
  expect(await screen.findByText('Booking confirmed')).toBeVisible()
  expect(write).toHaveBeenCalledOnce()
  await click('Done')
  expect(await screen.findByText('Sold out')).toBeVisible()
})

it('refreshes availability after a conflict instead of automatically buying again', async () => {
  write.mockResolvedValue(Response.json({ error: 'Not enough seats are available.' }, { status: 409 }))
  visit()
  await click('Book')
  await click('Confirm booking')
  expect(await screen.findByText(/not enough seats/i)).toBeVisible()
  await waitFor(() => expect(events).toHaveBeenCalledTimes(2))
  expect(write).toHaveBeenCalledOnce()
})

it('looks up an owned reference, confirms cancellation and retains the cancelled booking', async () => {
  visit('/bookings')
  await screen.findByText(booking.bookingReference)
  change('Booking reference', booking.bookingReference.toLowerCase())
  await click('Find booking')
  await waitFor(() => expect(reads.at(-1)?.searchParams.get('bookingReference')).toBe(booking.bookingReference))
  await click('Cancel booking')
  await click('Keep booking')
  expect(write).not.toHaveBeenCalled()
  await click('Cancel booking')
  const cancelled = { ...booking, status: 'cancelled', canCancel: false }
  history.mockReturnValue(Response.json({ bookings: [cancelled], pagination }))
  write.mockResolvedValue(Response.json({ booking: cancelled, seatsAvailable: 3 }))
  await click('Confirm cancellation')
  expect(await screen.findByText('Cancelled')).toBeVisible()
  expect(screen.getByText(booking.bookingReference)).toBeVisible()
  expect(write.mock.calls[0][0]).toBe('/api/bookings/42/cancel')
  expect(screen.queryByRole('button', { name: 'Cancel booking' })).toBeNull()
})

it('prevents cancellation for past or redeemed tickets and rejects a malformed reference', async () => {
  history.mockReturnValue(Response.json({ bookings: [
    { ...booking, canCancel: false, redeemedTickets: [1] },
    { ...booking, id: 55, event: { ...gig, startsAt: '2020-01-01T00:00:00Z' } },
  ], pagination }))
  visit('/bookings')
  await screen.findAllByText('Pixel Pop')
  expect(screen.queryByRole('button', { name: 'Cancel booking' })).toBeNull()
  change('Booking reference', 'oops')
  await click('Find booking')
  expect(await screen.findByText(/valid booking reference/i)).toBeVisible()
  expect(history).toHaveBeenCalledOnce()
})
