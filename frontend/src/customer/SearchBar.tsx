import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Search, SlidersHorizontal } from 'lucide-react'
import { pageNumber } from './data'

export const fields = [
  ['venue', 'Venue', 'text'], ['category', 'Category', 'text'],
  ['fromDate', 'From date', 'date'], ['toDate', 'To date', 'date'],
  ['minPrice', 'Min price (₹)', 'number'], ['maxPrice', 'Max price (₹)', 'number'],
] as const

export function filtersError(params: URLSearchParams) {
  const start = params.get('fromDate'), end = params.get('toDate')
  if ([start, end].some(day => day && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day))) return 'Enter a valid date.'
  if (start && end && start > end) return 'Start date must be on or before the end date.'
  const low = params.get('minPrice'), high = params.get('maxPrice')
  if ([low, high].some(v => v && !/^\d+(\.\d{1,2})?$/.test(v))) return 'Use a non-negative price with at most two decimal places.'
  if (low && high && Number(low) > Number(high)) return 'Minimum price must not exceed the maximum.'
}

export function eventUrl(params: URLSearchParams, analytics = false) {
  const search = new URLSearchParams()
  for (const key of ['name', ...fields.map(([id]) => id)]) {
    const value = params.get(key)?.trim()
    if (!value) continue
    if (key === 'fromDate' || key === 'toDate') {
      const local = value + (key === 'fromDate' ? 'T00:00:00' : 'T23:59:59.999')
      search.set(key, new Date(local).toISOString())
    } else search.set(key, value)
  }
  const path = analytics ? '/api/admin/analytics?' : search.size ? '/api/events/search?' : '/api/events?'
  search.set('limit', '12')
  search.set('page', String(pageNumber(params)))
  const sort = params.get('sortBy') ?? ''
  const options = analytics ? ['ticketsSold', 'revenue', 'checkedIn', 'cancelledBookings'] : ['ticketPrice']
  search.set('sortBy', options.includes(sort) ? sort : 'startsAt')
  search.set('order', params.get('order') === 'desc' ? 'desc' : 'asc')
  return path + search
}

export function SearchBar() {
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
