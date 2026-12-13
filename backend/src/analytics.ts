import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { ApiError } from './errors.js';
import { requireAdmin } from './authentication.js';
import { eventFilterSql } from './event-filter.js';
import { parseFilters, type EventFilters } from './event-input.js';
import { parseListOptions, type ListOptions } from './pagination.js';

// Count scans per booking before summing, so each purchase contributes its price exactly once.
// TOTAL handles empty groups and oversized sums. Only safe whole counts and paise are returned.
const byEvent = `
  SELECT analytics.id AS eventId, event_code AS eventCode, name, venue, category,
         starts_at_ms, seats_available AS seatsAvailable,
         COUNT(*) FILTER (WHERE b.status = 'confirmed') AS confirmedBookings,
         COUNT(*) FILTER (WHERE b.status = 'cancelled') AS cancelledBookings,
         TOTAL(b.tickets) FILTER (WHERE b.status = 'confirmed') AS ticketsSold,
         TOTAL(b.tickets) FILTER (WHERE b.status = 'cancelled') AS ticketsCancelled,
         TOTAL(b.total_price_paise) FILTER (WHERE b.status = 'confirmed') AS revenuePaise,
         TOTAL((
           SELECT COUNT(*) FROM tickets t WHERE t.booking_id = b.id AND t.redeemed_at_ms IS NOT NULL
         )) FILTER (WHERE b.status = 'confirmed') AS checkedIn
  FROM events AS analytics LEFT JOIN bookings b ON b.event_id = analytics.id
  WHERE ${eventFilterSql}
  GROUP BY analytics.id
`;

const zero = {
  confirmedBookings: 0, cancelledBookings: 0, ticketsSold: 0, ticketsCancelled: 0,
  revenuePaise: 0, seatsAvailable: 0, checkedIn: 0,
};
const fields = Object.keys(zero) as (keyof typeof zero)[];
const overflow = { error: 'Dashboard totals are too large to report accurately. Narrow the event filters.' };

function exactRupees(paise: number) {
  return Math.round((paise / 100) * 100) === paise;
}

function percentage(part: number, total: number) {
  return total === 0 ? 0 : Math.round(part * 10_000 / total) / 100;
}

function metrics({ revenuePaise, ...counts }: typeof zero) {
  const { ticketsSold, seatsAvailable, confirmedBookings, cancelledBookings, checkedIn } = counts;
  const capacity = seatsAvailable + ticketsSold;
  return {
    ...counts, capacity, revenue: revenuePaise / 100,
    occupancyRate: percentage(ticketsSold, capacity),
    cancellationRate: percentage(cancelledBookings, confirmedBookings + cancelledBookings),
    attendanceRate: percentage(checkedIn, ticketsSold),
  };
}

type PopularEvent = { eventId: number; eventCode: string; name: string; ticketsSold: number };

function dashboard(db: DatabaseSync, filters: EventFilters, { pagination, orderBy }: ListOptions) {
  const now = Date.now();
  const totals = { ...zero };
  const events = [];
  const popularEvents: PopularEvent[] = [];
  let totalEvents = 0;
  let upcomingEvents = 0;

  // One SQLite read supplies the summary, ranking and table from the same snapshot.
  const rows = db.prepare(byEvent + ' ORDER BY ' + orderBy).iterate(filters);
  for (const row of rows) {
    const counts = { ...zero };
    for (const field of fields) {
      counts[field] = Number(row[field]);
      totals[field] += counts[field];
      if (!Number.isSafeInteger(totals[field])) return overflow;
    }
    if (!Number.isSafeInteger(totals.seatsAvailable + totals.ticketsSold) || !exactRupees(counts.revenuePaise)) {
      return overflow;
    }
    const event = { eventId: Number(row.eventId), eventCode: String(row.eventCode), name: String(row.name) };
    if (counts.ticketsSold > 0) {
      popularEvents.push({ ...event, ticketsSold: counts.ticketsSold });
      popularEvents.sort((a, b) => b.ticketsSold - a.ticketsSold || a.eventId - b.eventId);
      if (popularEvents.length > 5) popularEvents.pop();
    }
    const start = Number(row.starts_at_ms);
    if (start > now) upcomingEvents++;
    if (!pagination || (totalEvents >= pagination.offset && events.length < pagination.limit)) {
      events.push({
        ...event, venue: row.venue, category: row.category, startsAt: new Date(start).toISOString(),
        ...metrics(counts),
      });
    }
    totalEvents++;
  }
  if (!exactRupees(totals.revenuePaise)) return overflow;
  return {
    generatedAt: new Date(now).toISOString(), currency: 'INR',
    summary: { totalEvents, upcomingEvents, ...metrics(totals) },
    popularEvents, events,
    pagination: pagination && {
      page: pagination.page, limit: pagination.limit, total: totalEvents,
      totalPages: Math.ceil(totalEvents / pagination.limit),
    },
  };
}

export function createAnalyticsRouter(db: DatabaseSync) {
  const router = Router();
  router.get('/', requireAdmin, (request, response) => {
    const query = request.query;
    const parsed = parseFilters(query);
    if (parsed.error !== undefined) throw new ApiError('BAD_REQUEST', parsed.error);
    const list = parseListOptions(query, 'analytics');
    if ('error' in list) throw new ApiError('BAD_REQUEST', list.error);
    const report = dashboard(db, parsed.filters, list.options);
    if ('error' in report) throw new ApiError('UNPROCESSABLE_ENTITY', report.error);
    response.set('Cache-Control', 'no-store').json(report);
  });
  return router;
}
