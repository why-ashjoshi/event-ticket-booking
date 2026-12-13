import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, MapPin, Search, SlidersHorizontal, Ticket } from 'lucide-react'
import type { Session } from '../api/session'
import { api, formatDate, money, pageNumber, useStarted, type LiveEvent, type Pagination } from './data'
import { LoadError, Pages } from './Shared'
import { Checkout } from './Checkout'
import { Poster } from './Poster'

const fields = [
  ['venue', 'Venue', 'text'], ['category', 'Category', 'text'],
  ['fromDate', 'From date', 'date'], ['toDate', 'To date', 'date'],
  ['minPrice', 'Min price (₹)', 'number'], ['maxPrice', 'Max price (₹)', 'number'],
] as const

function filtersError(params: URLSearchParams) {
  const start = params.get('fromDate'), end = params.get('toDate')
  if ([start, end].some(day => day && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day))) return 'Enter a valid date.'
  if (start && end && start > end) return 'Start date must be on or before the end date.'
  const low = params.get('minPrice'), high = params.get('maxPrice')
  if ([low, high].some(v => v && !/^\d+(\.\d{1,2})?$/.test(v))) return 'Use a non-negative price with at most two decimal places.'
  if (low && high && Number(low) > Number(high)) return 'Minimum price must not exceed the maximum.'
}

function eventUrl(params: URLSearchParams) {
  const search = new URLSearchParams()
  for (const key of ['name', ...fields.map(([id]) => id)]) {
    const value = params.get(key)?.trim()
    if (!value) continue
    if (key === 'fromDate' || key === 'toDate') {
      const local = value + (key === 'fromDate' ? 'T00:00:00' : 'T23:59:59.999')
      search.set(key, new Date(local).toISOString())
    } else search.set(key, value)
  }
  const path = search.size ? '/api/events/search?' : '/api/events?'
  search.set('limit', '12')
  search.set('page', String(pageNumber(params)))
  search.set('sortBy', params.get('sortBy') === 'ticketPrice' ? 'ticketPrice' : 'startsAt')
  search.set('order', params.get('order') === 'desc' ? 'desc' : 'asc')
  return path + search
}

function SearchBar() {
  const [params, set] = useSearchParams()
  const [open, toggle] = useState(false)
  const [error, setError] = useState('')
  const current = params.get('name') ?? ''
  const [previous, setPrevious] = useState(current)
  const [name, setName] = useState(current)
  if (previous !== current) {
    setPrevious(current)
    setName(current)
  }
  const count = fields.filter(([id]) => params.has(id)).length
  useEffect(() => {
    if (name.trim() === (params.get('name') ?? '')) return
    const timer = setTimeout(() => {
      const next = new URLSearchParams(params)
      if (name.trim()) next.set('name', name.trim())
      else next.delete('name')
      next.delete('page')
      set(next)
    }, 350)
    return () => clearTimeout(timer)
  }, [name, params, set])

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = new URLSearchParams(params)
    const values = new FormData(event.currentTarget)
    for (const [key] of fields) {
      const value = String(values.get(key) ?? '').trim()
      if (value) next.set(key, value)
      else next.delete(key)
    }
    const invalid = filtersError(next)
    if (invalid) return setError(invalid)
    if (name.trim()) next.set('name', name.trim())
    else next.delete('name')
    next.delete('page')
    set(next)
    toggle(false)
    setError('')
  }
  return <>
    <div className="search-row">
      <div className="search-input">
        <Search size={20} />
        <input aria-label="Event name" type="search" placeholder="Search by event name"
          value={name} onChange={event => setName(event.target.value)} />
      </div>
      <button className="outline-btn" aria-expanded={open} onClick={() => toggle(!open)}>
        <SlidersHorizontal size={18} /> Filters{count > 0 ? ' (' + count + ')' : ''}
      </button>
      {!!(count || name) && <button className="plain" onClick={() => {
        setName(''); setError(''); set({}); toggle(false)
      }}>Clear filters</button>}
    </div>
    {open && <form className="filters" onSubmit={apply} noValidate key={fields.map(([id]) => params.get(id)).join('|')}>
      {fields.map(([id, label, type]) => <label key={id}>{label}
        <input type={type} name={id} defaultValue={params.get(id) ?? ''} step={type === 'number' ? '0.01' : undefined}
          placeholder={id === 'category' ? 'Exact category' : id === 'venue' ? 'Any venue' : 'Any'} />
      </label>)}
      <div className="filter-bottom">
        <span>Dates use your local time.</span>
        {error && <p role="alert">{error}</p>}
        <button className="buy">Apply filters</button>
      </div>
    </form>}
  </>
}

function Card({ event, choose }: { event: LiveEvent, choose: () => void }) {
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
    </div>
  </article>
}

export function Explore({ auth }: { auth: Session }) {
  const [params, set] = useSearchParams()
  const [selected, select] = useState<LiveEvent>()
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
          {data.events.map(event => <Card key={event.id} event={event} choose={() => select(event)} />)}
        </div> : <div className="empty">
          <Ticket size={36} /><h3>{active ? 'No matching events' : 'No upcoming events'}</h3>
          <p>{active ? 'Try a different search or clear your filters.' : 'Check back soon for new dates.'}</p>
        </div>}
        <Pages info={data.pagination} />
      </>}
    {selected && <Checkout auth={auth} event={selected} close={() => select(undefined)} />}
  </>
}
