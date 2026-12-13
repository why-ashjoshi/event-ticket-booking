import { useEffect, useState } from 'react'
import type { Session } from '../api/session'

type EventDetails = {
  eventCode: string, name: string, venue: string, category: string, startsAt: string
}
export type LiveEvent = EventDetails & {
  id: number, ticketPrice: number, seatsAvailable: number, waitlistOnly?: boolean
}
export type Receipt = {
  id: number, bookingReference: string, eventId: number, tickets: number,
  ticketPrice: number, totalPrice: number, bookedAt: string, status: 'confirmed' | 'cancelled'
}
export type Booking = Receipt & { event: EventDetails, canCancel: boolean, redeemedTickets: number[] }
export type Pagination = { page: number, total: number, totalPages: number }

export class ServiceError extends Error {
  constructor(readonly status: number, message: string, readonly wait: number) { super(message) }
}

export async function responseFor(auth: Session, path: string, init: RequestInit = {}) {
  const timeout = AbortSignal.timeout(15000)
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  const response = await auth.request(path, { ...init, signal, cache: 'no-store' })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const wait = Number(response.headers.get('Retry-After'))
    const message = response.status < 500 && typeof body?.error === 'string'
      ? body.error : 'Couldn’t reach the booking service.'
    throw new ServiceError(response.status, message, Number.isSafeInteger(wait) && wait > 0 ? wait : 0)
  }
  return response
}

export async function api<T>(auth: Session, path: string, init: RequestInit = {}): Promise<T> {
  const response = await responseFor(auth, path, init)
  return response.json()
}

export function money(value: number) {
  return value === 0 ? 'Free' : '₹' + value.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2,
  })
}
export const formatDate = (iso: string) => new Date(iso).toLocaleString('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})

// Wake up when this particular event starts, including after a long background pause.
export function useStarted(iso: string) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    function check() {
      clearTimeout(timer)
      const left = Date.parse(iso) - Date.now()
      if (left > 0) timer = setTimeout(check, Math.min(left, 2147483647))
      else tick(Date.now())
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [iso])
  return Date.parse(iso) <= now
}

export function pageNumber(params: URLSearchParams) {
  const page = Number(params.get('page'))
  return Number.isSafeInteger(page * 12) && page > 0 && Number.isInteger(page) ? page : 1
}
