import type { Session } from '../api/session'
import { api, type Pagination } from '../customer/data'
import { useQuery } from '@tanstack/react-query'
import { eventUrl, filtersError } from '../customer/SearchBar'
import { useSearchParams } from 'react-router'

type Metrics = {
  ticketsSold: number, ticketsCancelled: number, confirmedBookings: number, cancelledBookings: number,
  revenue: number, capacity: number, seatsAvailable: number, checkedIn: number, attendanceRate: number,
  occupancyRate: number, cancellationRate: number
}
type Ranked = { eventId: number, name: string, eventCode: string, ticketsSold: number }
export type ReportEvent = Ranked & Metrics & { startsAt: string, venue: string, category: string }
type Report = {
  summary: Metrics & { totalEvents: number, upcomingEvents: number },
  events: ReportEvent[], popularEvents: Ranked[], pagination: Pagination, generatedAt: string
}

// Analytics includes events already in progress, unlike the upcoming ticket catalogue.
export function useReport(auth: Session) {
  const [params] = useSearchParams()
  const invalid = filtersError(params)
  const url = invalid ? '' : eventUrl(params, true)
  const query = useQuery({
    queryKey: ['analytics', url], enabled: !invalid,
    queryFn: ({ signal }) => api<Report>(auth, url, { signal }),
  })
  return { query, invalid }
}
