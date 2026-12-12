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

  // Check the round trip so fractions of a paise cannot be silently rounded.
  const paise = typeof ticketPrice === 'number' ? Math.round(ticketPrice * 100) : NaN;
  if (!Number.isSafeInteger(paise) || paise < 0 || paise / 100 !== ticketPrice) {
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

  const noFilters = { name: null, venue: null, category: null };
  router.get('/', (_request, response) => {
    response.json({ events: upcoming.all({ now: Date.now(), ...noFilters }) });
  });

  router.get('/search', (request, response) => {
    const filters: Record<string, string | null> = { ...noFilters };
    const query = request.query;
    for (const field of Object.keys(filters)) {
      const value = query[field];
      if (value === undefined) continue;
      if (typeof value !== 'string' || !value.trim()) {
        return response.status(400).json({ error: `Provide a single non-empty ${field}.` });
      }
      filters[field] = value.trim().toLowerCase();
    }
    response.json({ events: upcoming.all({ now: Date.now(), ...filters }) });
  });

  return router;
}
