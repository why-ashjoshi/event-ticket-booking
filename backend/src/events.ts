import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { requireAdmin } from './authentication.js';

function parseStart(value: unknown): number | undefined {
  if (typeof value !== 'string') return;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return;

  // Date.parse can roll a date such as February 30 into the next month.
  const day = new Date(match[1]);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== match[1]) return;
  const timestamp = Date.parse(value);
  if (Number.isFinite(timestamp)) return timestamp;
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
    SELECT ${eventFields} FROM events WHERE starts_at_ms > ? ORDER BY starts_at_ms, id
  `);

  router.post('/', requireAdmin, (request, response) => {
    const body = request.body ?? {};
    for (const field of ['eventCode', 'name', 'venue', 'category']) {
      if (typeof body[field] !== 'string' || !body[field].trim()) {
        return response.status(400).json({ error: `${field} must be a non-empty string.` });
      }
    }
    const startsAt = parseStart(body.startsAt);
    if (startsAt === undefined) {
      return response.status(400).json({ error: 'startsAt must be an ISO date and time with a time zone.' });
    }
    const price = body.ticketPrice;
    const paise = typeof price === 'number' ? Math.round(price * 100) : NaN;
    if (!Number.isSafeInteger(paise) || paise < 0 || paise / 100 !== price) {
      return response.status(400).json({ error: 'ticketPrice must be non-negative with up to two decimal places.' });
    }
    if (!Number.isSafeInteger(body.seatsAvailable) || body.seatsAvailable < 0) {
      return response.status(400).json({ error: 'seatsAvailable must be a non-negative integer.' });
    }

    const event = insert.get(
      body.eventCode.trim().toUpperCase(), body.name.trim(), body.venue.trim(),
      body.category.trim(), startsAt, paise, body.seatsAvailable,
    );
    if (!event) {
      return response.status(409).json({ error: 'This event code already exists.' });
    }
    response.status(201).json({ event });
  });

  router.get('/', (_request, response) => {
    response.json({ events: upcoming.all(Date.now()) });
  });

  return router;
}
