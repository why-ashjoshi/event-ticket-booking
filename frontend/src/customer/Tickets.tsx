import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, QrCode } from 'lucide-react'
import type { Session } from '../api/session'
import { formatDate, responseFor, ServiceError, useStarted, type Booking } from './data'
import { LoadError, Modal } from './Shared'

function TicketImage({ png, label, number }: { png: Blob, label: string, number: number }) {
  const image = useRef<HTMLImageElement>(null)
  const download = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    const objectUrl = URL.createObjectURL(png)
    image.current!.src = objectUrl
    download.current!.href = objectUrl
    return () => URL.revokeObjectURL(objectUrl)
  }, [png])
  return <>
    <img ref={image} alt={'QR code for ticket ' + number} width="260" height="260" />
    <a className="buy" ref={download} download={label + '-' + number + '.png'}><Download size={17} /> Download PNG</a>
  </>
}

function QR({ auth, booking, number }: { auth: Session, booking: Booking, number: number }) {
  const client = useQueryClient()
  const ticket = useQuery({
    queryKey: ['ticket', booking.id, number], gcTime: 0,
    queryFn: async ({ signal }) => {
      const path = '/api/bookings/' + booking.id + '/tickets/' + number + '/qr'
      const res = await responseFor(auth, path, { signal })
      if (res.headers.get('Content-Type')?.split(';')[0] !== 'image/png') throw Error('Invalid ticket')
      return res.blob()
    },
  })
  useEffect(() => {
    if (ticket.error instanceof ServiceError && [404, 409].includes(ticket.error.status)) {
      void client.invalidateQueries({ queryKey: ['bookings'] })
    }
  }, [ticket.error, client])
  if (ticket.isError) return <LoadError error={ticket.error} retry={ticket.refetch} />
  if (ticket.isPending) return <p role="status">Loading ticket…</p>
  return <TicketImage png={ticket.data} label={booking.bookingReference} number={number} />
}

export function Tickets({ auth, booking }: { auth: Session, booking: Booking }) {
  const [number, setNumber] = useState(0)
  const closed = useStarted(new Date(Date.parse(booking.event.startsAt) + 6 * 3600000).toISOString())
  const used = booking.redeemedTickets
  const cache = useQueryClient()
  if (booking.status !== 'confirmed') return null
  if (used.length >= booking.tickets) return <small>All tickets redeemed</small>
  if (closed) return <small>Check-in closed</small>
  function open() {
    const redeemed = new Set(used)
    let first = 1
    while (redeemed.has(first)) first++
    setNumber(first)
  }
  return <>
    <button className="buy" onClick={open}><QrCode size={17} /> Show tickets</button>
    {number > 0 && <Modal close={() => {
      setNumber(0)
      void cache.invalidateQueries({ queryKey: ['bookings'] })
    }}>
      <h2 id="dialog-heading">Your tickets</h2>
      <h3>{booking.event.name}</h3>
      <p>{formatDate(booking.event.startsAt)} · {booking.event.venue}</p>
      <div className="ticket-switch">
        <button className="outline-btn" aria-label="Previous ticket" disabled={number === 1}
          onClick={() => setNumber(number - 1)}><ChevronLeft size={18} /></button>
        <strong>Ticket {number} of {booking.tickets}</strong>
        <button className="outline-btn" aria-label="Next ticket" disabled={number >= booking.tickets}
          onClick={() => setNumber(number + 1)}><ChevronRight size={18} /></button>
      </div>
      <div className="ticket-code">
        <strong>{booking.bookingReference}</strong>
        {used.includes(number) ? <p>This ticket has already been redeemed.</p> :
          <QR key={number} auth={auth} booking={booking} number={number} />}
        <small>Each code admits one person. Keep it private.</small>
      </div>
    </Modal>}
  </>
}
