import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { requireAdmin } from './authentication.js';

function parseStart(value: unknown): number | undefined {
  if (typeof value !== 'string') return;
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return;

  // Date.parse can roll a date such as February 30 into the next month.
  const day = new Date(match[1]);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== match[1]) return;
  const start = new Date(value);
  const year = start.getUTCFullYear();
  if (year >= 0 && year <= 9999) return start.getTime();
}

function toPaise(price: unknown): number | undefined {
  if (typeof price !== 'number') return;
  // Check the round trip so fractions of a paise cannot be silently rounded.
  const paise = Math.round(price * 100);
  if (Number.isSafeInteger(paise) && paise >= 0 && paise / 100 === price) return paise;
}

function validateEvent(body: Record<string, unknown>) {
  const { eventCode, name, venue, category, ticketPrice, seatsAvailable } = body;
  const text = { eventCode, name, venue, category };
  for (const [field, value] of Object.entries(text)) {
    if (typeof value !== 'string' || !value.trim()) {
      return { error: `${field} must be a non-empty string.` };
    }
  }
  const startsAt = parseStart(body.startsAt);
  if (startsAt === undefined) {
    return { error: 'startsAt must be an ISO date and time with a time zone.' };
  }

  const paise = toPaise(ticketPrice);
  if (paise === undefined) {
    return { error: 'ticketPrice must be non-negative with up to two decimal places.' };
  }
  if (typeof seatsAvailable !== 'number' || !Number.isSafeInteger(seatsAvailable) || seatsAvailable < 0) {
    return { error: 'seatsAvailable must be a non-negative integer.' };
  }
  return {
    eventCode: String(eventCode).trim().toUpperCase(),
    name: String(name).trim(),
    venue: String(venue).trim(),
    category: String(category).trim(),
    startsAt, paise, seatsAvailable,
  };
}

const noFilters = {
  name: null, venue: null, category: null,
  fromDate: null, toDate: null, minPrice: null, maxPrice: null,
};

function parseFilters(query: Record<string, unknown>) {
  const filters: Record<string, string | number | null> = { ...noFilters };
  for (const field of Object.keys(noFilters)) {
    const raw = query[field];
    if (raw === undefined) continue;
    if (typeof raw !== 'string' || !raw.trim()) {
      return { error: `Provide a single non-empty ${field}.` };
    }
    const value = raw.trim();
    if (field === 'fromDate' || field === 'toDate') {
      const time = field === 'fromDate' ? 'T00:00:00.000Z' : 'T23:59:59.999Z';
      const date = parseStart(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + time : value);
      if (date === undefined) {
        return { error: `${field} must be a calendar date or an ISO timestamp with a time zone.` };
      }
      filters[field] = date;
    } else if (field === 'minPrice' || field === 'maxPrice') {
      const paise = /^\d+(\.\d{1,2})?$/.test(value) ? toPaise(Number(value)) : undefined;
      if (paise === undefined) {
        return { error: `${field} must be a non-negative price with up to two decimal places.` };
      }
      filters[field] = paise;
    } else {
      filters[field] = value.toLowerCase();
    }
  }
  const { fromDate, toDate, minPrice, maxPrice } = filters;
  if (fromDate !== null && toDate !== null && fromDate > toDate) {
    return { error: 'fromDate must be on or before toDate.' };
  }
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    return { error: 'minPrice must be less than or equal to maxPrice.' };
  }
  return { filters };
}

const eventFields = `
  id, event_code AS eventCode, name, venue, category,
  strftime('%Y-%m-%dT%H:%M:%fZ', starts_at_ms / 1000.0, 'unixepoch') AS startsAt,
  price_paise / 100.0 AS ticketPrice, seats_available AS seatsAvailable
`;

export function createEventsRouter(db: DatabaseSync) {
  const router = Router();
  const insert = db.prepare(`
    INSERT INTO events (event_code, name, venue, category, starts_at_ms, price_paise, seats_available)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(event_code) DO NOTHING
    RETURNING ${eventFields}
  `);
  const upcoming = db.prepare(`
    SELECT ${eventFields} FROM events
    WHERE starts_at_ms > :now
      AND (:name IS NULL OR instr(lowercase(name), :name) > 0)
      AND (:venue IS NULL OR instr(lowercase(venue), :venue) > 0)
      AND (:category IS NULL OR lowercase(category) = :category)
      AND (:fromDate IS NULL OR starts_at_ms >= :fromDate)
      AND (:toDate IS NULL OR starts_at_ms <= :toDate)
      AND (:minPrice IS NULL OR price_paise >= :minPrice)
      AND (:maxPrice IS NULL OR price_paise <= :maxPrice)
    ORDER BY starts_at_ms, id
  `);

  router.post('/', requireAdmin, (request, response) => {
    const input = validateEvent(request.body ?? {});
    if (input.error !== undefined) return response.status(400).json(input);
    const event = insert.get(
      input.eventCode, input.name, input.venue, input.category,
      input.startsAt, input.paise, input.seatsAvailable,
    );
    if (!event) {
      return response.status(409).json({ error: 'This event code already exists.' });
    }
    response.status(201).json({ event });
  });

  router.get('/', (_request, response) => {
    response.json({ events: upcoming.all({ now: Date.now(), ...noFilters }) });
  });

  router.get('/search', (request, response) => {
    const result = parseFilters(request.query);
    if (result.error !== undefined) return response.status(400).json(result);
    response.json({ events: upcoming.all({ now: Date.now(), ...result.filters }) });
  });

  return router;
}
