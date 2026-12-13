import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'

const event = { id: 5, eventCode: 'PX', name: 'Pixel Night', category: 'Music', venue: 'Hall A',
  startsAt: new Date(Date.now() + 3600000).toISOString(), ticketPrice: 125.25, seatsAvailable: 0 }
const entry = { ...event, id: 77, eventId: 5, position: 2, tickets: 2, joinedAt: new Date().toISOString() }
const booking = { id: 19, eventId: 5, bookingReference: 'BK-7K9M-P4RX-2W6H', tickets: 2,
  event, totalPrice: 250.5, ticketPrice: 125.25, status: 'confirmed', redeemedTickets: [], canCancel: true, bookedAt: entry.joinedAt }
const pagination = { page: 1, total: 1, totalPages: 1, limit: 12 }
const metrics = { ticketsSold: 2, checkedIn: 1, ticketsCancelled: 1, revenue: 250.5, confirmedBookings: 1,
  cancelledBookings: 1, seatsAvailable: 0, capacity: 2, occupancyRate: 100, attendanceRate: 50, cancellationRate: 50 }
const report = {
  summary: { ...metrics, totalEvents: 13, upcomingEvents: 7, revenue: 5025.75, ticketsSold: 40 },
  events: [{ ...event, ...metrics, eventId: 5, startsAt: new Date(Date.now() - 60000).toISOString() }],
  popularEvents: [{ eventId: 5, name: event.name, ticketsSold: 2, eventCode: 'PX' }],
  generatedAt: entry.joinedAt, pagination: { ...pagination, total: 13, totalPages: 2 },
}
const ticket = { eventId: 5, bookingReference: booking.bookingReference, ticketNumber: 1, tickets: 2, canRedeem: true, redeemedAt: null }
const write = vi.fn<typeof fetch>()
const queue = vi.fn(() => Response.json({ entries: [entry] }))
const history = vi.fn(() => Response.json({ bookings: [booking], pagination }))
const paths: string[] = []
const click = async (name: string) => userEvent.click(await screen.findByRole('button', { name }))
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  paths.length = 0
  write.mockReset()
  queue.mockReset()
  history.mockReset()
})
function visit(path: string, role = 'user') {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/health') return Response.json({ status: 'ok' })
    if (url === '/api/auth/refresh') return Response.json({ token: 'access', user: { id: 2, email: 'a@example.test', role } })
    if (new Headers(init.headers).get('Authorization') !== 'Bearer access') throw Error('Missing token')
    paths.push(url)
    if (init.method && init.method !== 'GET') return write(url, init)
    if (url.startsWith('/api/events?')) return Response.json({ events: [event], pagination })
    if (url === '/api/waitlist/me') return queue()
    if (url.startsWith('/api/bookings/me')) return history()
    if (url.endsWith('/qr')) return new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'image/png' } })
    if (url.startsWith('/api/admin/analytics')) return Response.json(report)
    throw Error('Unexpected URL')
  })
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

it('requires consent for the whole group before joining at the displayed price', async () => {
  write.mockResolvedValue(Response.json({ entry }, { status: 201 }))
  visit('/events')
  await click('Join waitlist')
  fill('Tickets', '2')
  expect(screen.getByText('₹250.50')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Confirm request' })).toBeDisabled()
  await userEvent.click(screen.getByRole('checkbox'))
  fill('Tickets', '0')
  expect(screen.getByRole('button', { name: 'Confirm request' })).toBeDisabled()
  fill('Tickets', '2')
  const consent = screen.getByRole('checkbox') as HTMLInputElement
  if (!consent.checked) await userEvent.click(consent)
  await click('Confirm request')
  expect(await screen.findByText(/position 2/i)).toBeVisible()
  expect(write.mock.calls[0][0]).toBe('/api/events/5/waitlist')
  expect(JSON.parse(String(write.mock.calls[0][1]?.body))).toEqual({ tickets: 2 })
})

it('withdraws only the selected entry after confirmation and handles 204', async () => {
  visit('/waitlist')
  await click('Leave waitlist')
  await click('Keep request')
  expect(write).not.toHaveBeenCalled()
  await click('Leave waitlist')
  queue.mockReturnValue(Response.json({ entries: [] }))
  write.mockResolvedValue(new Response(null, { status: 204 }))
  await click('Confirm withdrawal')
  expect(await screen.findByText('No pending requests')).toBeVisible()
  expect(write.mock.calls[0][0]).toBe('/api/waitlist/77')
  expect(write.mock.calls[0][1]?.method).toBe('DELETE')
})

it('shows a refreshed queue and lets a promoted buyer find the confirmed booking', async () => {
  visit('/waitlist')
  await screen.findByText(/position 2/i)
  queue.mockReturnValue(Response.json({ entries: [] }))
  await click('Refresh waitlist')
  await screen.findByText('No pending requests')
  await userEvent.click(screen.getByRole('link', { name: 'My bookings' }))
  expect(await screen.findByText(booking.bookingReference)).toBeVisible()
})

it('loads just the selected PNG, offers a download and releases object URLs on change and close', async () => {
  const revoke = vi.fn()
  class LocalURL extends URL {
    static createObjectURL = vi.fn(() => 'blob:test-ticket')
    static revokeObjectURL = revoke
  }
  vi.stubGlobal('URL', LocalURL)
  visit('/bookings')
  await click('Show tickets')
  expect(await screen.findByRole('img', { name: /QR code for ticket 1/i })).toBeVisible()
  expect(screen.getByRole('link', { name: 'Download PNG' })).toHaveAttribute('download', booking.bookingReference + '-1.png')
  expect(paths.filter(path => path.endsWith('/qr'))).toEqual(['/api/bookings/19/tickets/1/qr'])
  await click('Next ticket')
  await screen.findByRole('img', { name: /QR code for ticket 2/i })
  expect(paths).toContain('/api/bookings/19/tickets/2/qr')
  await click('Close')
  expect(revoke).toHaveBeenCalledTimes(2)
})

it('withholds cancelled or redeemed tickets and cancellation controls', async () => {
  history.mockReturnValue(Response.json({ bookings: [
    { ...booking, status: 'cancelled' }, { ...booking, id: 20, redeemedTickets: [1, 2] },
  ], pagination }))
  visit('/bookings')
  expect(await screen.findByText('All tickets redeemed')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Show tickets' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Cancel booking' })).toBeNull()
})

it.each(['/admin/check-in','/admin/analytics'])('denies a buyer access to %s', async path => {
  visit(path)
  expect(await screen.findByText('Admin access required')).toBeVisible()
  expect(paths).toHaveLength(0)
})

it('selects an already started event, verifies, invalidates edits and requires separate redemption', async () => {
  visit('/admin/check-in', 'admin')
  await click('Select event')
  write.mockImplementation(async () => Response.json({ ticket }))
  fill('Ticket code', 'scanned-value')
  await click('Verify ticket')
  expect(await screen.findByText('Ready to admit')).toBeVisible()
  expect(write.mock.calls[0][0]).toBe('/api/events/5/tickets/verify')
  expect(write).toHaveBeenCalledOnce()
  fill('Ticket code', 'new-scan')
  expect(screen.queryByRole('button', { name: 'Redeem ticket' })).toBeNull()
  await click('Verify ticket')
  await screen.findByText('Ready to admit')
  write.mockResolvedValueOnce(Response.json({ ticket: { ...ticket, canRedeem: false, redeemedAt: entry.joinedAt } }))
  await click('Redeem ticket')
  expect(await screen.findByText('Admitted')).toBeVisible()
  expect(write.mock.calls[2][0]).toBe('/api/events/5/tickets/redeem')
  expect(JSON.parse(String(write.mock.calls[2][1]?.body))).toEqual({ code: 'new-scan' })
  expect(screen.queryByRole('button', { name: 'Redeem ticket' })).toBeNull()
})

it('handles early, wrong-event and used scans without exposing an admit button', async () => {
  visit('/admin/check-in', 'admin')
  await click('Select event')
  write.mockResolvedValueOnce(Response.json({ ticket: { ...ticket, canRedeem: false } }))
  fill('Ticket code', 'early')
  await click('Verify ticket')
  expect(await screen.findByText(/not open yet/i)).toBeVisible()
  for (const error of ['Ticket not found for this event.', 'Ticket already redeemed.']) {
    write.mockResolvedValueOnce(Response.json({ error }, { status: 409 }))
    fill('Ticket code', error)
    await click('Verify ticket')
    expect(await screen.findByText(error)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Redeem ticket' })).toBeNull()
  }
})

it('reports camera denial and keeps manual entry available', async () => {
  visit('/admin/check-in', 'admin')
  await click('Select event')
  await click('Start camera')
  expect(await screen.findByText(/camera unavailable/i)).toBeVisible()
  expect(screen.getByLabelText('Ticket code')).toBeEnabled()
})

it('renders server totals independently of the page and forwards search and sort', async () => {
  visit('/admin/analytics?category=Music', 'admin')
  const table = await screen.findByRole('table', { name: 'Event performance' })
  expect(within(table).getByText('₹250.50')).toBeVisible()
  expect(screen.getByText('₹5,025.75')).toBeVisible()
  expect(screen.getByText('Popular events')).toBeVisible()
  fill('Sort by', 'revenue:desc')
  await click('Next')
  await waitFor(() => expect(paths.at(-1)).toContain('page=2'))
  const url = new URL(paths.at(-1)!, location.origin)
  expect(url.pathname).toBe('/api/admin/analytics')
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ category: 'Music', sortBy: 'revenue', order: 'desc' })
  expect(screen.getByText('₹5,025.75')).toBeVisible()
})
