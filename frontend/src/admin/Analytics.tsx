import { useSearchParams } from 'react-router'
import { BadgeIndianRupee, CalendarDays, RefreshCw, ScanLine, Ticket } from 'lucide-react'
import type { Session } from '../api/session'
import { formatDate } from '../customer/data'
import { LoadError, Pages } from '../customer/Shared'
import { SearchBar } from '../customer/SearchBar'
import { useReport } from './report'

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const ordering = [
  ['startsAt', 'Start date'], ['ticketsSold', 'Tickets sold'], ['revenue', 'Revenue'],
  ['checkedIn', 'Check-ins'], ['cancelledBookings', 'Cancellations'],
]

export function Analytics({ auth }: { auth: Session }) {
  const { query, invalid } = useReport(auth)
  const [params, set] = useSearchParams()
  const sort = (params.get('sortBy') ?? 'startsAt') + ':' + (params.get('order') ?? 'asc')
  const data = query.data
  const summary = data?.summary
  return <>
    <title>Analytics · eventmaxx</title>
    <div className="banner"><h1>Analytics</h1></div>
    <SearchBar />
    {invalid ? <p role="alert">{invalid}</p> : query.isError ?
      <LoadError error={query.error} retry={query.refetch} /> : !data || !summary ?
        <p role="status">Loading report…</p> : <>
      <div className="report-header">
        <span>All matching events · Updated {formatDate(data.generatedAt)}</span>
        <button className="outline-btn" disabled={query.isFetching} onClick={() => query.refetch()}>
          <RefreshCw size={16} /> Refresh report
        </button>
      </div>
      <div className="stat-grid">
        <article><span><CalendarDays /> Events</span><strong>{summary.totalEvents}</strong>
          <small>{summary.upcomingEvents} upcoming</small></article>
        <article><span><Ticket /> Tickets sold</span><strong>{summary.ticketsSold}</strong>
          <small>{summary.confirmedBookings} confirmed bookings</small></article>
        <article><span><BadgeIndianRupee /> Revenue</span><strong>{rupees.format(summary.revenue)}</strong>
          <small>Confirmed tickets only</small></article>
        <article><span><ScanLine /> Checked in</span><strong>{summary.checkedIn}</strong>
          <small>{summary.attendanceRate}% attendance</small></article>
      </div>
      <div className="insights">
        <section><h2>Popular events</h2>
          {data.popularEvents.length === 0 ? <p>No tickets sold for these events yet.</p> :
            <ol>{data.popularEvents.map(item => <li key={item.eventId}>
              <div><span>{item.name} · {item.eventCode}</span><b>{item.ticketsSold} sold</b></div>
              <progress value={item.ticketsSold} max={data.popularEvents[0].ticketsSold} aria-label={item.name + ' ticket sales'} />
            </li>)}</ol>}
        </section>
        <section><h2>Capacity and cancellations</h2>
          <dl>{[
            ['Total capacity', summary.capacity], ['Available seats', summary.seatsAvailable],
            ['Occupancy', summary.occupancyRate + '%'], ['Cancelled bookings', summary.cancelledBookings],
            ['Cancelled tickets', summary.ticketsCancelled], ['Cancellation rate', summary.cancellationRate + '%'],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </section>
      </div>
      <div className="list-title"><h2>Event performance</h2>
        <label>Sort by<select aria-label="Sort by" value={sort} onChange={e => {
          const [sortBy, order] = e.target.value.split(':')
          const next = new URLSearchParams(params)
          next.set('sortBy', sortBy)
          next.set('order', order)
          next.delete('page')
          set(next)
        }}>
          {ordering.flatMap(([key, label]) => ['desc', 'asc'].map(dir =>
            <option key={key + dir} value={key + ':' + dir}>{label} {dir === 'desc' ? '↓' : '↑'}</option>))}
        </select></label>
      </div>
      {data.events.length === 0 ? <p className="empty">No events on this page.</p> :
        <table aria-label="Event performance" className="performance">
          <thead><tr><th>Event</th><th>Sold / capacity</th><th>Revenue</th><th>Bookings</th><th>Cancelled</th><th>Checked in</th></tr></thead>
          <tbody>{data.events.map(event => <tr key={event.eventId}>
            <th scope="row">{event.name}<small>{event.eventCode} · {formatDate(event.startsAt)}</small></th>
            <td data-label="Sold / capacity">{event.ticketsSold} / {event.capacity}<small>{event.occupancyRate}% full</small></td>
            <td data-label="Revenue">{rupees.format(event.revenue)}</td>
            <td data-label="Bookings">{event.confirmedBookings}<small>confirmed</small></td>
            <td data-label="Cancelled">{event.cancelledBookings}<small>{event.ticketsCancelled} tickets</small></td>
            <td data-label="Checked in">{event.checkedIn}<small>{event.attendanceRate}% attendance</small></td>
          </tr>)}</tbody>
        </table>}
      <Pages info={data.pagination} />
    </>}
  </>
}
