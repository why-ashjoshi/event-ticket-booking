import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { CalendarDays, Check, Pencil, Plus, RefreshCw, Search, TicketPlus, Trash2, X } from 'lucide-react'
import type { Session } from '../api/session'
import { api, formatDate, money, pageNumber, ServiceError, useStarted, type LiveEvent, type Pagination } from '../customer/data'
import { LoadError, Modal, Pages, useCooldown } from '../customer/Shared'
import { Poster } from '../customer/Poster'
import { EventEditor } from './EventEditor'
import { message, positiveSeats, useEventChange } from './events'
import './admin.css'

type Selection = { event: LiveEvent, action: 'edit' | 'seats' | 'delete' }
type Props = { auth: Session, saved: (notice: string) => void }

function InventoryDialog({ auth, selection, close, saved }: Props & { selection: Selection, close: () => void }) {
  const { action, event } = selection
  const adding = action === 'seats'
  const [count, setCount] = useState('')
  const started = useStarted(event.startsAt)
  const change = useEventChange(auth, result => {
    const left = result.seatsAvailable
    saved(adding ? 'Added ' + count + ' to ' + result.name + '. ' + left + (left === 1 ? ' seat available.' : ' seats available.')
      : result.name + ' deleted.')
  })
  const { isPending, error } = change
  const delay = useCooldown(error)
  const blocked = error && (!(error instanceof ServiceError) || error.status >= 500 ||
    [403, 404, 409].includes(error.status))
  const invalid = adding && !positiveSeats(count)
  const disabled = isPending || invalid || !!delay || started || !!blocked
  return <Modal close={close} busy={isPending}>
    <h2 id="dialog-heading">{adding ? 'Add seats' : 'Delete event?'}</h2>
    <h3>{event.name}</h3>
    <p className="muted">{event.eventCode} · {formatDate(event.startsAt)}</p>
    <form onSubmit={e => {
      e.preventDefault()
      if (disabled) return
      const suffix = '/' + event.id
      change.mutate(adding ? { method: 'POST', suffix: suffix + '/add-seats', body: { seats: Number(count) } }
        : { method: 'DELETE', suffix })
    }} noValidate>
      {adding ? <>
        <div className="admin-field">
          <label htmlFor="increment">Seats to add</label>
          <input id="increment" type="number" min="1" step="1" inputMode="numeric" value={count}
            onChange={e => setCount(e.target.value)} disabled={isPending || !!blocked} placeholder="1" />
        </div>
        {count && invalid && <p role="alert">Use a positive whole number.</p>}
        <p>{event.seatsAvailable} available when opened. Waitlisted buyers may receive new seats immediately.</p>
      </> : <p>This permanently removes the event. Events with booking history cannot be deleted.</p>}
      {started && <p role="alert">The event has started. Refresh the list.</p>}
      {error && <p role="alert">{adding && (!(error instanceof ServiceError) || error.status >= 500) ?
        'Check current availability before adding more seats. The last request may have succeeded.' : message(error)}</p>}
      <div className="pop-actions">
        <button className="outline-btn" type="button" onClick={close} disabled={isPending}>
          {blocked || started ? 'Close' : adding ? 'Cancel' : 'Keep event'}
        </button>
        {!blocked && !started && <button className="buy" disabled={disabled}>
          {isPending ? 'Saving…' : delay ? 'Retry in ' + delay + 's' : adding ? 'Confirm addition' : 'Confirm deletion'}
        </button>}
      </div>
    </form>
  </Modal>
}

function EventRow({ event, select }: { event: LiveEvent, select: (choice: Selection) => void }) {
  const started = useStarted(event.startsAt)
  return <tr>
    <td><div className="admin-name">
      <Poster category={event.category} id={event.id} />
      <div><strong>{event.name}</strong><small>#{event.id} · {event.eventCode} · {event.category}</small></div>
    </div></td>
    <td><time dateTime={event.startsAt}>{formatDate(event.startsAt)}</time><small>{event.venue}</small></td>
    <td data-title="Price">{money(event.ticketPrice)}</td>
    <td data-title="Available"><span className="seat-tag">{started ? 'Started' : event.seatsAvailable || 'Sold out'}</span>
      {event.waitlistOnly && <small>Waitlist only</small>}</td>
    <td><div className="row-actions">
      <button disabled={started} onClick={() => select({ event, action: 'edit' })}><Pencil /> Edit</button>
      <button disabled={started} onClick={() => select({ event, action: 'seats' })}><TicketPlus /> Add seats</button>
      <button disabled={started} onClick={() => select({ event, action: 'delete' })}><Trash2 /> Delete</button>
    </div></td>
  </tr>
}

function EventTable({ auth, saved }: Props) {
  const [params, set] = useSearchParams()
  const [selection, select] = useState<Selection>()
  const name = params.get('name')?.trim() ?? ''
  const query = new URLSearchParams({ limit: '12', page: String(pageNumber(params)) })
  if (name) query.set('name', name)
  const url = (name ? '/api/events/search?' : '/api/events?') + query
  const list = useQuery({
    queryKey: ['events', url],
    queryFn: ({ signal }) => api<{ events: LiveEvent[], pagination: Pagination }>(auth, url, { signal }),
  })
  function finish(text: string) {
    select(undefined)
    saved(text)
    if (selection?.action === 'delete' && list.data?.events.length === 1 && list.data.pagination.page > 1) {
      const next = new URLSearchParams(params)
      next.set('page', String(list.data.pagination.page - 1))
      set(next, { replace: true })
    }
  }
  return <>
    <div className="admin-toolbar">
      <h2>Upcoming events {list.data && <span>{list.data.pagination.total}</span>}</h2>
      <form className="search-input" onSubmit={e => {
        e.preventDefault()
        const value = String(new FormData(e.currentTarget).get('name')).trim()
        set(value ? { name: value } : {})
      }}>
        <input key={name} name="name" type="search" aria-label="Search events by name" defaultValue={name} placeholder="Search events by name" />
        {name && <button type="button" aria-label="Clear search" onClick={() => set({})}><X /></button>}
        <button aria-label="Search"><Search /></button>
      </form>
      <button className="outline-btn" disabled={list.isFetching || list.isError} onClick={() => list.refetch()} aria-label="Refresh events" title="Refresh events">
        <RefreshCw size={17} className={list.isFetching ? 'motion-safe:animate-spin' : ''} />
      </button>
    </div>
    {list.isPending ? <p role="status">Loading events…</p> : list.isError ?
      <LoadError error={list.error} retry={list.refetch} /> : <>
        {list.data.events.length ? <table className="event-table" aria-label="Upcoming events">
          <thead><tr><th>Event</th><th>When and where</th><th>Price</th><th>Available</th><th>Actions</th></tr></thead>
          <tbody>{list.data.events.map(event => <EventRow key={event.id} event={event} select={select} />)}</tbody>
        </table> : <div className="empty">
          <CalendarDays size={38} /><h3>{name ? 'No matching events' : 'No upcoming events'}</h3>
          {name ? <button className="plain" onClick={() => set({})}>Show all events</button> : <p>Create an event to open ticket bookings.</p>}
        </div>}
        <Pages info={list.data.pagination} />
      </>}
    {selection && (selection.action === 'edit' ?
      <EventEditor auth={auth} event={selection.event} close={() => select(undefined)} saved={event => finish(event.name + ' updated.')} />
      : <InventoryDialog auth={auth} selection={selection} close={() => select(undefined)} saved={finish} />)}
  </>
}

export function Admin({ auth, creating }: { auth: Session, creating: boolean }) {
  const navigate = useNavigate()
  const [notice, setNotice] = useState('')
  function back() { void navigate('/admin/events', { replace: true }) }
  if (creating) return <EventEditor auth={auth} close={back} saved={event => {
    setNotice(event.name + ' created. Event ID #' + event.id + ' · ' + event.eventCode)
    back()
  }} />
  return <>
    <title>Manage events · eventmaxx</title>
    <div className="banner manage-banner">
      <h1>Manage events</h1>
      <Link to="/admin/events/new" className="buy" onClick={() => setNotice('')}><Plus size={18} /> Create event</Link>
    </div>
    {notice && <div className="saved" role="status"><Check size={18} /> {notice}
      <button aria-label="Dismiss" onClick={() => setNotice('')}><X size={18} /></button>
    </div>}
    <EventTable auth={auth} saved={setNotice} />
  </>
}
