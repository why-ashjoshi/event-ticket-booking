import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, ScanLine } from 'lucide-react'
import type { Session } from '../api/session'
import { api, formatDate, ServiceError } from '../customer/data'
import { LoadError, Pages, useCooldown } from '../customer/Shared'
import { SearchBar } from '../customer/SearchBar'
import { useReport, type ReportEvent } from './report'
import { Scanner } from './Scanner'

type Admission = {
  eventId: number, bookingReference: string, ticketNumber: number, tickets: number,
  canRedeem: boolean, redeemedAt: string | null
}
type Action = 'verify' | 'redeem'

function Gate({ auth, event, back }: { auth: Session, event: ReportEvent, back: () => void }) {
  const [code, setCode] = useState('')
  const cache = useQueryClient()
  const scan = useMutation({
    gcTime: 0, retry: false,
    mutationFn: async (action: Action) => {
      const path = '/api/events/' + event.eventId + '/tickets/' + action
      const result = await api<{ ticket: Admission }>(auth, path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code.trim() }),
      })
      if (result.ticket?.eventId !== event.eventId ||
        (action === 'redeem' && !result.ticket.redeemedAt)) throw Error('Unexpected ticket response')
      return result.ticket
    },
    onSettled: (_data, _error, action) => {
      if (action === 'redeem') {
        void cache.invalidateQueries({ queryKey: ['analytics'] })
        void cache.invalidateQueries({ queryKey: ['bookings'] })
      }
    },
  })
  const delay = useCooldown(scan.error)
  const ticket = scan.data
  const busy = scan.isPending
  const admitted = !!ticket?.redeemedAt
  function clear() {
    setCode('')
    scan.reset()
  }
  return <>
    <button className="admin-back" disabled={busy} onClick={back}><ArrowLeft size={16} /> Change event</button>
    <div className="gate">
      <section>
        <h2>{event.name}</h2>
        <p>{event.eventCode} · {event.venue}</p>
        <p>{formatDate(event.startsAt)}</p>
        <p className="gate-window">Admission opens 2 hours before the event and closes 6 hours after it starts.</p>
      </section>
      <section className="reader">
        <h2>Ticket check</h2>
        {!admitted && <>
          {!code && <Scanner found={setCode} clear={clear} disabled={busy || delay > 0} />}
          <form onSubmit={e => {
            e.preventDefault()
            if (code.trim() && !busy && !delay && !ticket?.canRedeem) scan.mutate('verify')
          }}>
            <div className="admin-field">
              <label htmlFor="scan-code">Ticket code</label>
              <input id="scan-code" type="text" autoComplete="off" autoCapitalize="none" spellCheck={false}
                placeholder="Paste the full scanned code" readOnly={busy} value={code}
                onChange={e => {
                  if (!delay) scan.reset()
                  setCode(e.target.value)
                }} />
            </div>
            <div className="scan-actions">
              {!ticket?.canRedeem && <button className="buy" disabled={busy || !code.trim() || delay > 0}>
                <ScanLine size={18} />{busy ? 'Checking…' : delay ? 'Retry in ' + delay + 's' : 'Verify ticket'}
              </button>}
              {code && <button className="plain" type="button" onClick={clear} disabled={busy || delay > 0}>Clear code</button>}
            </div>
          </form>
        </>}
        {scan.error && <p role="alert">{scan.error instanceof ServiceError && scan.error.status < 500 ?
          scan.error.message : 'No confirmation received. Verify the ticket again before admitting anyone.'}</p>}
        {ticket && <div className="scan-result" role="status">
          <strong>{admitted ? 'Admitted' : ticket.canRedeem ? 'Ready to admit' : 'Check-in is not open yet'}</strong>
          <p>{ticket.bookingReference} · Ticket {ticket.ticketNumber} of {ticket.tickets}</p>
          {ticket.redeemedAt && <p>{formatDate(ticket.redeemedAt)}</p>}
          {admitted ? <button className="buy" onClick={clear}>Scan next ticket</button> :
            ticket.canRedeem && <button className="buy" disabled={busy} onClick={() => scan.mutate('redeem')}>
              <Check size={18} />Redeem ticket
            </button>}
        </div>}
      </section>
    </div>
  </>
}

function EventPicker({ auth, choose }: { auth: Session, choose: (event: ReportEvent) => void }) {
  const { query, invalid } = useReport(auth)
  return <>
    <SearchBar />
    <div className="list-title"><h2>Choose an event</h2><p>Includes events already in progress.</p></div>
    {invalid ? <p role="alert">{invalid}</p> : query.isError ? <LoadError error={query.error} retry={query.refetch} /> :
      query.isPending ? <p role="status">Loading events…</p> : <>
        <div className="gate-list">
          {query.data.events.map(event => <article key={event.eventId}>
            <div><h3>{event.name}</h3><p>{event.eventCode} · {event.venue}</p><p>{formatDate(event.startsAt)}</p></div>
            <button className="buy" onClick={() => choose(event)}>Select event</button>
          </article>)}
        </div>
        {!query.data.events.length && <p className="empty">No events on this page.</p>}
        <Pages info={query.data.pagination} />
      </>}
  </>
}

export function CheckIn({ auth }: { auth: Session }) {
  const [event, select] = useState<ReportEvent>()
  return <>
    <title>Check-in · eventmaxx</title>
    <div className="banner"><h1>Check-in</h1></div>
    {event ? <Gate auth={auth} event={event} back={() => select(undefined)} /> :
      <EventPicker auth={auth} choose={select} />}
  </>
}
