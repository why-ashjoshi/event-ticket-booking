import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { requireAdmin } from './authentication.js';
import { noFilters, parseFilters, validateEvent } from './event-input.js';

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
