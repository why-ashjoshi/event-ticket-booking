import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, MapPin, Ticket } from 'lucide-react'
import type { Session } from '../api/session'
import { api, formatDate, money, useStarted, type LiveEvent, type Pagination } from './data'
import { LoadError, Pages } from './Shared'
import { Checkout } from './Checkout'
import { Poster } from './Poster'
import { JoinWaitlist } from './Waitlist'

import { SearchBar, eventUrl, fields, filtersError } from './SearchBar'

function Card({ event, choose, join }: { event: LiveEvent, choose: () => void, join: () => void }) {
  const started = useStarted(event.startsAt)
  const seats = event.seatsAvailable
  const reason = started ? 'Started' : event.waitlistOnly ? 'Waitlist only' : !seats ? 'Sold out' : ''
  return <article className="event-card">
    <Poster category={event.category} id={event.id} />
    <div className="event-text">
      <h3>{event.name}</h3>
      <p><CalendarDays /> <time dateTime={event.startsAt}>{formatDate(event.startsAt)}</time></p>
      <p><MapPin /> {event.venue}</p>
      <div className="purchase-row">
        <div><strong>{money(event.ticketPrice)}</strong>
          <span>{reason || seats + (seats === 1 ? ' seat left' : ' seats left')}</span>
        </div>
        <button className="buy" onClick={choose} disabled={!!reason}><Ticket size={18} />Book</button>
      </div>
      {reason && !started && <button className="outline-btn mt-3" onClick={join}>Join waitlist</button>}
    </div>
  </article>
}

export function Explore({ auth }: { auth: Session }) {
  const [params, set] = useSearchParams()
  const [selected, select] = useState<LiveEvent>()
  const [waiting, setWaiting] = useState<LiveEvent>()
  const invalid = filtersError(params)
  const url = invalid ? '' : eventUrl(params)
  const list = useQuery({
    queryKey: ['events', url], enabled: !invalid,
    queryFn: ({ signal }) => api<{ events: LiveEvent[], pagination: Pagination }>(auth, url, { signal }),
  })
  const data = list.data
  const active = params.has('name') || fields.some(([id]) => params.has(id))
  const sort = (params.get('sortBy') ?? 'startsAt') + ':' + (params.get('order') ?? 'asc')
  return <>
    <title>Explore events · eventmaxx</title>
    <div className="banner"><h1>Explore events</h1></div>
    <SearchBar />
    <div className="list-title">
      <h2>Upcoming events {data && <span>{data.pagination.total}</span>}</h2>
      <label>Sort by
        <select aria-label="Sort by" value={sort} onChange={e => {
          const [sortBy, order] = e.target.value.split(':')
          const next = new URLSearchParams(params)
          next.set('sortBy', sortBy); next.set('order', order); next.delete('page')
          set(next)
        }}>
          <option value="startsAt:asc">Soonest first</option>
          <option value="startsAt:desc">Latest first</option>
          <option value="ticketPrice:asc">Price low to high</option>
          <option value="ticketPrice:desc">Price high to low</option>
        </select>
      </label>
    </div>
    {invalid ? <p role="alert">{invalid}</p> : list.isPending ? <p role="status">Loading events…</p> :
      list.isError ? <LoadError error={list.error} retry={list.refetch} /> :
      data && <>
        {data.events.length ? <div className="event-grid">
          {data.events.map(event => <Card key={event.id} event={event} choose={() => select(event)} join={() => setWaiting(event)} />)}
        </div> : <div className="empty">
          <Ticket size={36} /><h3>{active ? 'No matching events' : 'No upcoming events'}</h3>
          <p>{active ? 'Try a different search or clear your filters.' : 'Check back soon for new dates.'}</p>
        </div>}
        <Pages info={data.pagination} />
      </>}
    {selected && <Checkout auth={auth} event={selected} close={() => select(undefined)} />}
    {waiting && <JoinWaitlist auth={auth} event={waiting} close={() => setWaiting(undefined)} />}
  </>
}
