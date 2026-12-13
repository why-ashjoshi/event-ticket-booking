import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Check, Minus, Plus } from 'lucide-react'
import type { Session } from '../api/session'
import { api, formatDate, money, ServiceError, useStarted, type LiveEvent, type Receipt } from './data'
import { Modal, useCooldown } from './Shared'

export function Checkout({ auth, event, close }: { auth: Session, event: LiveEvent, close: () => void }) {
  const cache = useQueryClient()
  const [quantity, setQuantity] = useState('1')
  const started = useStarted(event.startsAt)
  const intent = useRef<string | null>(null)
  const locked = useRef(false)
  const tickets = Number(quantity)
  const total = Math.round(event.ticketPrice * 100) * tickets
  const valid = /^[1-9]\d*$/.test(quantity) && Number.isSafeInteger(tickets) &&
    tickets <= event.seatsAvailable && Number.isSafeInteger(total)
  const order = useMutation({
    mutationFn: async ({ key, count }: { key: string, count: number }) => {
      const result = await api<{ booking: Receipt }>(auth, '/api/events/' + event.id + '/book', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ tickets: count }),
      })
      if (!result.booking?.bookingReference) throw Error('Missing receipt')
      return result.booking
    },
    onSettled: (receipt, error) => {
      locked.current = false
      if (receipt || error instanceof ServiceError && [404, 409].includes(error.status)) {
        void cache.invalidateQueries({ queryKey: ['events'] })
      }
      void cache.invalidateQueries({ queryKey: ['bookings'] })
    },
  })
  const delay = useCooldown(order.error)
  const error = order.error
  const conflict = error instanceof ServiceError && [400, 404, 409].includes(error.status)
  const frozen = order.isPending || !!error
  const receipt = order.data
  const uncertain = error && (!(error instanceof ServiceError) || error.status >= 500)
  function confirm() {
    if (!valid || locked.current || delay || conflict || Date.parse(event.startsAt) <= Date.now()) return
    intent.current ??= crypto.randomUUID()
    locked.current = true
    order.mutate({ key: intent.current, count: tickets })
  }
  return <Modal close={close} busy={order.isPending}>
    <h2 id="dialog-heading">{receipt ? (receipt.status === 'cancelled' ? 'Booking cancelled' : 'Booking confirmed') : 'Review booking'}</h2>
    <h3>{event.name}</h3>
    <p>{formatDate(event.startsAt)} · {event.venue}</p>
    {receipt ? <>
      <div className="summary"><span>Booking reference</span><strong>{receipt.bookingReference}</strong></div>
      <div className="summary"><span>{receipt.tickets} × {money(receipt.ticketPrice)}</span><strong>{money(receipt.totalPrice)}</strong></div>
      <div className="pop-actions">
        <button className="outline-btn" onClick={close}>Done</button>
        <Link className="buy" to="/bookings">My bookings</Link>
      </div>
    </> : <>
      <div className="summary">
        <div><label htmlFor="tickets">Tickets</label><span>{money(event.ticketPrice)} each</span></div>
        <div className="counter">
          <button aria-label="One fewer ticket" disabled={frozen || !(tickets > 1)} onClick={() => setQuantity(String(tickets - 1))}><Minus /></button>
          <input id="tickets" value={quantity} type="number" inputMode="numeric" step="1"
            min="1" max={event.seatsAvailable} disabled={frozen} aria-invalid={!valid}
            onChange={e => setQuantity(e.target.value)} />
          <button aria-label="One more ticket" disabled={frozen || !valid || tickets >= event.seatsAvailable}
            onClick={() => setQuantity(String(tickets + 1))}><Plus /></button>
        </div>
      </div>
      {!valid && <p role="alert">Choose a whole number from 1 to {event.seatsAvailable}.</p>}
      <div className="summary"><span>Estimated total</span><strong>{valid ? money(total / 100) : '—'}</strong></div>
      {started && <p role="alert">This event has started.</p>}
      {error && <p role="alert">{uncertain ? 'We couldn’t confirm the result. Retry this booking or check My bookings before placing another order.' : error.message}</p>}
      {uncertain && <Link className="plain" to="/bookings">Check My bookings</Link>}
      <div className="pop-actions">
        <button className="outline-btn" disabled={order.isPending} onClick={close}>{conflict ? 'Back to events' : 'Cancel'}</button>
        {!conflict && <button className="buy" disabled={!valid || order.isPending || started || delay > 0} onClick={confirm}>
          <Check size={18} />{order.isPending ? 'Booking…' : delay ? 'Retry in ' + delay + 's' : error ? 'Retry booking' : 'Confirm booking'}
        </button>}
      </div>
    </>}
  </Modal>
}
