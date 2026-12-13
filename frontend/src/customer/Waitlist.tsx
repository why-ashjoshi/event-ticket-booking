import { useState } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, ListOrdered, RefreshCw } from 'lucide-react'
import type { Session } from '../api/session'
import { api, formatDate, money, responseFor, ServiceError, useStarted, type LiveEvent } from './data'
import { LoadError, Modal, useCooldown } from './Shared'

type Entry = Pick<LiveEvent, 'id' | 'eventCode' | 'name' | 'startsAt' | 'ticketPrice'> & {
  eventId: number, position: number, tickets: number, joinedAt: string
}

function useRefreshLists() {
  const cache = useQueryClient()
  return () => {
    for (const key of ['events', 'waitlist', 'bookings', 'analytics']) {
      void cache.invalidateQueries({ queryKey: [key] })
    }
  }
}

export function JoinWaitlist({ auth, event, close }: { auth: Session, event: LiveEvent, close: () => void }) {
  const [count, setCount] = useState('1')
  const [consent, setConsent] = useState(false)
  const started = useStarted(event.startsAt)
  const tickets = Number(count)
  const total = Math.round(event.ticketPrice * 100) * tickets
  const valid = /^[1-9]\d*$/.test(count) && Number.isSafeInteger(tickets) && Number.isSafeInteger(total)
  const join = useMutation({
    mutationFn: () => api<{ entry: Entry }>(auth, '/api/events/' + event.id + '/waitlist', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tickets }),
    }),
    onSettled: useRefreshLists(),
  })
  const delay = useCooldown(join.error)
  const entry = join.data?.entry
  const disabled = join.isPending || started || !valid || !consent || delay > 0
  return <Modal close={close} busy={join.isPending}>
    <h2 id="dialog-heading">{entry ? 'On the waitlist' : 'Join waitlist'}</h2>
    <h3>{event.name}</h3><p>{formatDate(event.startsAt)} · {event.venue}</p>
    {entry ? <>
      <div className="summary"><strong>Position {entry.position}</strong><span>{entry.tickets} × {money(entry.ticketPrice)}</span></div>
      <p>Your group will be booked automatically when enough seats open.</p>
      <div className="pop-actions"><button className="outline-btn" onClick={close}>Done</button>
        <Link className="buy" to="/waitlist">View waitlist</Link></div>
    </> : <form onSubmit={e => {
      e.preventDefault()
      if (!disabled && Date.parse(event.startsAt) > Date.now()) join.mutate()
    }} noValidate>
      <div className="admin-field">
        <label htmlFor="group-size">Tickets</label>
        <input id="group-size" type="number" min="1" step="1" inputMode="numeric" value={count}
          disabled={join.isPending} onChange={e => { setCount(e.target.value); setConsent(false) }} />
      </div>
      {!valid && <p role="alert">Enter a positive whole number of tickets.</p>}
      <div className="summary"><span>{money(event.ticketPrice)} each</span><strong>{valid ? money(total / 100) : '—'}</strong></div>
      <p>Groups are served in order and kept together. You can withdraw before confirmation.</p>
      <label className="consent"><input type="checkbox" checked={consent} disabled={join.isPending}
        onChange={e => setConsent(e.target.checked)} />
        I agree to automatic booking for my group at the price when I join.
      </label>
      {started && <p role="alert">This event has started.</p>}
      {join.error && <p role="alert">{join.error instanceof ServiceError ? join.error.message :
        'Couldn’t confirm the request. Check your waitlist before trying again.'}</p>}
      <div className="pop-actions">
        <button className="outline-btn" type="button" disabled={join.isPending} onClick={close}>Cancel</button>
        <button className="buy" disabled={disabled}>{join.isPending ? 'Joining…' : delay ? 'Retry in ' + delay + 's' : 'Confirm request'}</button>
      </div>
    </form>}
  </Modal>
}

function Withdraw({ auth, entry, close }: { auth: Session, entry: Entry, close: () => void }) {
  const remove = useMutation({
    mutationFn: () => responseFor(auth, '/api/waitlist/' + entry.id, { method: 'DELETE' }),
    onSuccess: close, onSettled: useRefreshLists(),
  })
  const delay = useCooldown(remove.error)
  const gone = remove.error instanceof ServiceError && remove.error.status === 404
  return <Modal close={close} busy={remove.isPending}>
    <h2 id="dialog-heading">Leave waitlist?</h2>
    <h3>{entry.name}</h3>
    <p>You will lose your place for the entire group of {entry.tickets}.</p>
    {remove.error && <p role="alert">{gone ? 'This request is no longer pending. Check My bookings.' :
      'Couldn’t confirm withdrawal. Refresh the waitlist and try again.'}</p>}
    <div className="pop-actions">
      <button className="outline-btn" onClick={close} disabled={remove.isPending}>{gone ? 'Close' : 'Keep request'}</button>
      {!gone && <button className="buy" disabled={remove.isPending || delay > 0}
        onClick={() => remove.mutate()}>{delay ? 'Retry in ' + delay + 's' : 'Confirm withdrawal'}</button>}
    </div>
  </Modal>
}

export function Waitlist({ auth }: { auth: Session }) {
  const [choice, select] = useState<Entry>()
  const list = useQuery({
    queryKey: ['waitlist'], queryFn: ({ signal }) => api<{ entries: Entry[] }>(auth, '/api/waitlist/me', { signal }),
    refetchInterval: state => state.state.data?.entries.length && !state.state.error ? 15000 : false,
  })
  return <>
    <title>Waitlist · eventmaxx</title>
    <div className="banner"><h1>My waitlist</h1></div>
    <div className="list-title">
      <h2>Pending requests {list.data && <span>{list.data.entries.length}</span>}</h2>
      <button className="outline-btn" disabled={list.isFetching || list.isError} onClick={() => list.refetch()}>
        <RefreshCw size={16} /> Refresh waitlist</button>
    </div>
    {list.isError ? <LoadError error={list.error} retry={list.refetch} /> : list.isPending ?
      <p role="status">Checking your place…</p> : <>
        {list.data.entries.length ? list.data.entries.map(entry => <article key={entry.id} className="booking-row">
          <div className="event-text">
            <div className="booking-header"><span>Position {entry.position}</span><strong>{entry.eventCode}</strong></div>
            <h3>{entry.name}</h3><p><CalendarDays /> {formatDate(entry.startsAt)}</p>
            <small>Joined {formatDate(entry.joinedAt)}</small>
          </div>
          <div className="booking-total">
            <span>{entry.tickets} × {money(entry.ticketPrice)}</span>
            <strong>{money(Math.round(entry.ticketPrice * 100) * entry.tickets / 100)}</strong>
            <button className="outline-btn" onClick={() => select(entry)}>Leave waitlist</button>
          </div>
        </article>) : <div className="empty"><ListOrdered size={34} /><h3>No pending requests</h3>
          <Link to="/events" className="buy">Explore events</Link></div>}
        <p className="queue-help">Confirmed groups move to <Link className="plain" to="/bookings">booking history</Link> automatically.</p>
      </>}
    {choice && <Withdraw entry={choice} auth={auth} close={() => select(undefined)} />}
  </>
}
