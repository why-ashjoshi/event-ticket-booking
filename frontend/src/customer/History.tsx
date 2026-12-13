import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, MapPin, Search, Ticket } from 'lucide-react'
import type { Session } from '../api/session'
import { api, formatDate, money, pageNumber, ServiceError, useStarted, type Booking, type Pagination } from './data'
import { LoadError, Modal, Pages, useCooldown } from './Shared'
import { Tickets } from './Tickets'

function Cancel({ booking, auth, close }: { booking: Booking, auth: Session, close: () => void }) {
  const cache = useQueryClient()
  const started = useStarted(booking.event.startsAt)
  const cancel = useMutation({
    mutationFn: () => api(auth, '/api/bookings/' + booking.id + '/cancel', { method: 'POST' }),
    onSuccess: close,
    onSettled: () => {
      void cache.invalidateQueries({ queryKey: ['bookings'] })
      void cache.invalidateQueries({ queryKey: ['events'] })
    },
  })
  const delay = useCooldown(cancel.error)
  const conflict = cancel.error instanceof ServiceError && [409, 404].includes(cancel.error.status)
  return <Modal close={close} busy={cancel.isPending}>
    <h2 id="dialog-heading">Cancel booking?</h2>
    <h3>{booking.event.name}</h3>
    <p>{booking.bookingReference}</p>
    <p className="my-4">This will cancel {booking.tickets === 1 ? 'your ticket' : 'all ' + booking.tickets + ' tickets'}. You can’t undo this.</p>
    {started && <p role="alert">This event has started.</p>}
    {cancel.error && <p role="alert">{cancel.error instanceof ServiceError ? cancel.error.message : 'Check your booking status before trying again.'}</p>}
    <div className="pop-actions">
      <button className="outline-btn" disabled={cancel.isPending} onClick={close}>{cancel.error ? 'Close' : 'Keep booking'}</button>
      {!conflict && <button className="buy" disabled={started || cancel.isPending || delay > 0}
        onClick={() => cancel.mutate()}>{delay ? 'Retry in ' + delay + 's' : cancel.isPending ? 'Cancelling…' : 'Confirm cancellation'}</button>}
    </div>
  </Modal>
}

function BookingRow({ booking, open, auth }: { booking: Booking, open: () => void, auth: Session }) {
  const { event, tickets, canCancel, status, redeemedTickets } = booking
  const started = useStarted(event.startsAt)
  const cancelled = status === 'cancelled'
  return <article className="booking-row">
    <div className="event-text">
      <div className="booking-header"><strong>{booking.bookingReference}</strong>
        <span className={cancelled ? 'inactive' : ''}>{cancelled ? 'Cancelled' : 'Confirmed'}</span></div>
      <h3>{event.name}</h3>
      <p><CalendarDays /> {formatDate(event.startsAt)}</p>
      <p><MapPin /> {event.venue}</p>
      <small>Booked on {formatDate(booking.bookedAt)}</small>
    </div>
    <div className="booking-total">
      <span>{tickets} {tickets === 1 ? 'ticket' : 'tickets'} × {money(booking.ticketPrice)}</span>
      <strong>{money(booking.totalPrice)}</strong>
      <Tickets auth={auth} booking={booking} />
      {!cancelled && (started || redeemedTickets.length > 0 || !canCancel ?
        <small>{redeemedTickets.length ? 'Cancellation locked after check-in' : started ? 'Event started' : 'Cancellation unavailable'}</small> :
        <button className="outline-btn" onClick={open}>Cancel booking</button>)}
    </div>
  </article>
}

export function History({ auth }: { auth: Session }) {
  const [params, set] = useSearchParams()
  const [selected, select] = useState<Booking>()
  const [invalid, setInvalid] = useState(false)
  const page = pageNumber(params)
  const reference = params.get('bookingReference') ?? ''
  const query = new URLSearchParams({ page: String(page), limit: '12' })
  if (reference) query.set('bookingReference', reference)
  const list = useQuery<{ bookings: Booking[], pagination: Pagination }>({
    queryKey: ['bookings', query.toString()],
    refetchInterval: state => state.state.error ? false : 20000,
    queryFn: ({ signal }) => api<{ bookings: Booking[], pagination: Pagination }>(auth, '/api/bookings/me?' + query, { signal }),
  })
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = String(new FormData(event.currentTarget).get('reference')).trim().toUpperCase()
    if (value && !/^BK(?:-[A-HJ-NP-Z2-9]{4}){3}$/.test(value)) return setInvalid(true)
    setInvalid(false)
    set(value ? { bookingReference: value } : {})
  }
  return <>
    <title>My bookings · eventmaxx</title>
    <div className="banner"><h1>My bookings</h1></div>
    <form className="search-row" onSubmit={search}>
      <div className="search-input">
        <Search size={20} />
        <input key={reference} type="search" aria-label="Booking reference" placeholder="BK-7K9M-P4RX-2W6H"
          name="reference" defaultValue={reference} onChange={() => setInvalid(false)} />
      </div>
      <button className="outline-btn">Find booking</button>
      {reference && <button className="plain" type="button" onClick={() => { set({}); setInvalid(false) }}>Show all</button>}
    </form>
    {invalid && <p role="alert">Enter a valid booking reference like BK-7K9M-P4RX-2W6H.</p>}
    <div className="list-title"><h2>Booking history {list.data && <span>{list.data.pagination.total}</span>}</h2></div>
    {list.isPending ? <p role="status">Loading bookings…</p> : list.isError ?
      <LoadError error={list.error} retry={list.refetch} /> : <>
        {list.data.bookings.length ? list.data.bookings.map(booking =>
          <BookingRow key={booking.id} booking={booking} auth={auth} open={() => select(booking)} />) :
          <div className="empty"><Ticket size={36} /><h3>{reference ? 'No matching booking' : 'No bookings yet'}</h3>
            <Link className="buy" to="/events">Explore events</Link></div>}
        <Pages info={list.data.pagination} />
      </>}
    {selected && <Cancel auth={auth} booking={selected} close={() => select(undefined)} />}
  </>
}
