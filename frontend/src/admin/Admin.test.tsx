import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { App } from '../App'

const event = {
  id: 18, eventCode: 'EM-18', name: 'City Beats', category: 'Music', venue: 'Pune Arena',
  startsAt: '2099-06-10T14:00:33.321Z', ticketPrice: 250.75, seatsAvailable: 2,
}
const writes = vi.fn<typeof fetch>()
const reads = vi.fn(() => Response.json({
  events: [event], pagination: { total: 1, totalPages: 1, page: 1 },
}))
beforeEach(() => {
  writes.mockReset()
  reads.mockReset()
})

function visit(path = '/admin/events', role = 'admin') {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/health') return Response.json({ status: 'ok' })
    if (url === '/api/auth/refresh') {
      return Response.json({ user: { id: 2, email: 'm@example.com', role }, token: 'access' })
    }
    if (new Headers(init.headers).get('Authorization') !== 'Bearer access') throw Error('Missing token')
    if (!init.method || init.method === 'GET') return reads()
    return writes(url, init)
  })
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}
const click = async (name: string) => userEvent.click(await screen.findByRole('button', { name }))
const input = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
function fill() {
  input('Event name', 'City Beats')
  input('Event code', 'em-18')
  input('Venue', 'Pune Arena')
  input('Category', 'Music')
  input('Start date and time', '2099-06-10T19:30')
  input('Ticket price (₹)', '250.75')
  input('Initial seats', '2')
}
function sent() {
  const [path, options] = writes.mock.calls[0]
  return { path, method: options?.method, data: options?.body ? JSON.parse(String(options.body)) : null }
}

it('shows admin navigation only for the server-reported admin role', async () => {
  visit('/events', 'user')
  await screen.findByText('City Beats')
  expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull()
})

it('blocks a direct non-admin visit without reading inventory or making changes', async () => {
  visit('/admin/events/new', 'user')
  expect(await screen.findByText('Admin access required')).toBeVisible()
  expect(reads).not.toHaveBeenCalled()
  expect(writes).not.toHaveBeenCalled()
})

it('opens the management table from Explore and creates a future event with a zoned timestamp', async () => {
  writes.mockResolvedValue(Response.json({ event }, { status: 201 }))
  visit('/events')
  await userEvent.click(await screen.findByRole('link', { name: 'Admin' }))
  expect(await screen.findByText('City Beats')).toBeVisible()
  await userEvent.click(screen.getByRole('link', { name: 'Create event' }))
  fill()
  await click('Create event')
  expect(await screen.findByRole('status')).toHaveTextContent(/created.*18/i)
  expect(sent()).toEqual({ path: '/api/events', method: 'POST', data: {
    name: event.name, eventCode: event.eventCode, venue: event.venue, category: event.category,
    startsAt: new Date('2099-06-10T19:30').toISOString(), ticketPrice: 250.75, seatsAvailable: 2,
  } })
  expect(writes).toHaveBeenCalledTimes(1)
})

it('validates whitespace, past dates, fractional seats and sub-paise prices before saving', async () => {
  visit('/admin/events/new')
  await screen.findByLabelText('Event name')
  fill()
  input('Venue', '  ')
  input('Start date and time', '2001-01-01T10:00')
  input('Ticket price (₹)', '1.001')
  input('Initial seats', '1.3')
  await click('Create event')
  expect(await screen.findByText(/future date/i)).toBeVisible()
  expect(screen.getByText(/enter a venue/i)).toBeVisible()
  expect(screen.getByText(/decimal places/i)).toBeVisible()
  expect(screen.getByText(/whole number/i)).toBeVisible()
  expect(writes).not.toHaveBeenCalled()
})

it('keeps the draft after a duplicate code and permits a free event with zero seats', async () => {
  writes.mockResolvedValue(Response.json({ error: 'This event code already exists.' }, { status: 409 }))
  visit('/admin/events/new')
  await screen.findByLabelText('Event name')
  fill()
  input('Ticket price (₹)', '0')
  input('Initial seats', '0')
  await click('Create event')
  expect(await screen.findByText(/code already exists/i)).toBeVisible()
  expect(screen.getByLabelText('Event name')).toHaveValue('City Beats')
  expect(screen.getByLabelText('Event code')).toHaveAttribute('aria-invalid', 'true')
  expect(sent().data).toMatchObject({ seatsAvailable: 0, ticketPrice: 0 })
})

it('edits only changed fields, leaving availability and timestamp precision intact', async () => {
  writes.mockResolvedValue(Response.json({ event: { ...event, venue: 'Hall B', seatsAvailable: 0 } }))
  visit()
  await click('Edit')
  expect(screen.queryByLabelText('Initial seats')).toBeNull()
  input('Venue', 'Hall B')
  await click('Save changes')
  expect(await screen.findByRole('status')).toHaveTextContent(/updated/i)
  expect(sent()).toEqual({ path: '/api/events/18', method: 'PUT', data: { venue: 'Hall B' } })
  await waitFor(() => expect(reads).toHaveBeenCalledTimes(2))
})

it('confirms only positive whole seat additions and reports availability after waitlist fulfilment', async () => {
  writes.mockResolvedValue(Response.json({ event: { ...event, seatsAvailable: 1 } }))
  visit()
  await click('Add seats')
  for (const bad of ['-1', '0', '1.5', '']) {
    input('Seats to add', bad)
    expect(screen.getByRole('button', { name: 'Confirm addition' })).toBeDisabled()
  }
  input('Seats to add', '4')
  expect(writes).not.toHaveBeenCalled()
  await click('Confirm addition')
  expect(await screen.findByRole('status')).toHaveTextContent(/1 seat available/i)
  expect(sent()).toEqual({ path: '/api/events/18/add-seats', method: 'POST', data: { seats: 4 } })
})

it('requires a refresh after an uncertain addition instead of repeating an inventory change', async () => {
  writes.mockRejectedValue(new TypeError('offline'))
  visit()
  await click('Add seats')
  input('Seats to add', '4')
  await click('Confirm addition')
  expect(await screen.findByRole('alert')).toHaveTextContent(/check.*availability/i)
  expect(screen.queryByRole('button', { name: 'Confirm addition' })).toBeNull()
  expect(writes).toHaveBeenCalledOnce()
})

it('keeps a protected event visible and explains the server conflict', async () => {
  writes.mockResolvedValue(Response.json({ error: 'Events with booking history cannot be deleted.' }, { status: 409 }))
  visit()
  await click('Delete')
  await click('Keep event')
  expect(writes).not.toHaveBeenCalled()
  await click('Delete')
  await click('Confirm deletion')
  expect(await screen.findByRole('alert')).toHaveTextContent(/booking history/i)
  expect(within(screen.getByRole('table')).getByText('City Beats')).toBeVisible()
  expect(sent()).toEqual({ path: '/api/events/18', method: 'DELETE', data: null })
})

it('removes an unused event only after a successful delete and shows the empty state', async () => {
  writes.mockResolvedValue(Response.json({ event }))
  visit()
  await click('Delete')
  reads.mockReturnValue(Response.json({ events: [], pagination: { total: 0, totalPages: 0, page: 1 } }))
  await click('Confirm deletion')
  expect(await screen.findByText('No upcoming events')).toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent(/deleted/i)
})
