import { z } from 'zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Session } from '../api/session'
import { api, ServiceError, type LiveEvent } from '../customer/data'

const validPrice = /^\d+(\.\d{1,2})?$/
const isWhole = (value: string) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value))
export const positiveSeats = (value: string) => isWhole(value) && Number(value) > 0
export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone

// datetime-local controls expect wall time, whereas the API accepts only zoned timestamps.
function localTime(iso: string) {
  const date = new Date(iso)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString()
    .slice(0, -1).replace(/\.000$/, '').replace(/T(\d\d:\d\d):00$/, 'T$1')
}

export const eventSchema = z.object({
  eventCode: z.string().trim().min(1, 'Enter an event code.').toUpperCase(),
  name: z.string().trim().min(1, 'Enter an event name.'),
  venue: z.string().trim().min(1, 'Enter a venue.'),
  category: z.string().trim().min(1, 'Enter a category.'),
  startsAt: z.string().refine(value => {
    const date = new Date(value)
    return date.getTime() > Date.now() && localTime(date.toISOString()).slice(0, 16) === value.slice(0, 16)
  }, 'Choose a valid future date and time.'),
  ticketPrice: z.string().refine(value => {
    const paise = Math.round(Number(value) * 100)
    return validPrice.test(value) && Number.isSafeInteger(paise) && paise / 100 === Number(value)
  }, 'Use a non-negative price with up to two decimal places.'),
  seatsAvailable: z.string().refine(isWhole, 'Enter a whole number of seats, zero or more.').optional(),
})

export type Draft = z.infer<typeof eventSchema>
export function initialDraft(event?: LiveEvent): Draft {
  return event ? {
    name: event.name, eventCode: event.eventCode, category: event.category, venue: event.venue,
    startsAt: localTime(event.startsAt), ticketPrice: String(event.ticketPrice),
  } : { name: '', eventCode: '', category: '', venue: '', startsAt: '', ticketPrice: '', seatsAvailable: '' }
}

export function payload(draft: Draft, event?: LiveEvent) {
  const { seatsAvailable, startsAt, ticketPrice, ...text } = draft
  const values = { ...text, startsAt: new Date(startsAt).toISOString(), ticketPrice: Number(ticketPrice) }
  if (!event) return { ...values, seatsAvailable: Number(seatsAvailable) }
  // Preserve concurrent changes to other fields, especially bookings made while editing.
  return Object.fromEntries(Object.entries(values).filter(([key, value]) =>
    key === 'startsAt' ? startsAt !== localTime(event.startsAt) && value !== event.startsAt :
      value !== event[key as keyof typeof values]))
}

type Change = { method: 'POST' | 'PUT' | 'DELETE', suffix: string, body?: object }
export function useEventChange(auth: Session, saved: (event: LiveEvent) => void) {
  const cache = useQueryClient()
  return useMutation({
    mutationFn: async ({ method, suffix, body }: Change) => {
      const result = await api<{ event: LiveEvent }>(auth, '/api/events' + suffix, {
        method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      })
      if (!Number.isSafeInteger(result.event?.id)) throw Error('Missing event response')
      return result.event
    },
    retry: false,
    onSuccess: saved,
    onSettled: () => {
      void cache.invalidateQueries({ queryKey: ['events'] })
      void cache.invalidateQueries({ queryKey: ['bookings'] })
    },
  })
}

export function message(error: Error) {
  if (error instanceof ServiceError && error.status < 500) return error.message
  return 'We couldn’t confirm this change. Check the event list before trying again.'
}
