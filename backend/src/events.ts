import type { DatabaseSync } from 'node:sqlite';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { requireAdmin } from './authentication.js';
import { bookingWriteError, ticketError } from './booking-routes.js';
import { bookTickets } from './bookings.js';
import { noFilters, parseFilters, validateEvent } from './event-input.js';
import { parseListOptions, readList } from './pagination.js';
import { rateLimit } from './rate-limit.js';
import { scanTicket } from './tickets.js';

const eventFields = `
  id, event_code AS eventCode, name, venue, category,
  strftime('%Y-%m-%dT%H:%M:%fZ', starts_at_ms / 1000.0, 'unixepoch') AS startsAt,
  price_paise / 100.0 AS ticketPrice, seats_available AS seatsAvailable
`;

const SQLITE_CONSTRAINT_UNIQUE = 2067;
const editableFields = ['name', 'venue', 'category', 'startsAt', 'ticketPrice', 'eventCode', 'seatsAvailable'];

const requireEventId: RequestHandler = (request, response, next) => {
  const value = request.params.id;
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== value) {
    return response.status(400).json({ error: 'Invalid event ID.' });
  }
  response.locals.eventId = id;
  next();
};

export function createEventsRouter(db: DatabaseSync) {
  const router = Router();
  const findEvent = db.prepare(`SELECT ${eventFields} FROM events WHERE id = ?`);
  const remove = db.prepare('DELETE FROM events WHERE id = ?');
  const addSeats = db.prepare(`
    UPDATE events SET seats_available = seats_available + ?
    WHERE id = ? AND seats_available <= ? - (
      SELECT COALESCE(SUM(tickets), 0) FROM bookings
      WHERE event_id = events.id AND status = 'confirmed'
    )
    RETURNING ${eventFields}
  `);
  const update = db.prepare(`
    UPDATE events SET event_code = ?, name = ?, venue = ?, category = ?,
      starts_at_ms = ?, price_paise = ?
    WHERE id = ?
    RETURNING ${eventFields}
  `);
  const insert = db.prepare(`
    INSERT INTO events (event_code, name, venue, category, starts_at_ms, price_paise, seats_available)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(event_code) DO NOTHING
    RETURNING ${eventFields}
  `);
  const upcoming = `
    FROM events
    WHERE starts_at_ms > :now
      AND (:name IS NULL OR instr(lowercase(name), :name) > 0)
      AND (:venue IS NULL OR instr(lowercase(venue), :venue) > 0)
      AND (:category IS NULL OR lowercase(category) = :category)
      AND (:fromDate IS NULL OR starts_at_ms >= :fromDate)
      AND (:toDate IS NULL OR starts_at_ms <= :toDate)
      AND (:minPrice IS NULL OR price_paise >= :minPrice)
      AND (:maxPrice IS NULL OR price_paise <= :maxPrice)
  `;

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

  router.put('/:id', requireAdmin, requireEventId, (request, response) => {
    const id = response.locals.eventId;
    const changes = request.body ?? {};
    if (!editableFields.some(field => Object.hasOwn(changes, field))) {
      return response.status(400).json({ error: 'Supply at least one event field.' });
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const current = findEvent.get(id);
      if (!current) return response.status(404).json({ error: 'Event not found.' });
      const input = validateEvent({ ...current, ...changes });
      if (input.error !== undefined) return response.status(400).json(input);
      if (input.seatsAvailable !== current.seatsAvailable) {
        return response.status(409).json({ error: 'Seat count differs. Refresh the event and use add-seats to increase availability.' });
      }
      const event = update.get(
        input.eventCode, input.name, input.venue, input.category, input.startsAt, input.paise, id,
      );
      db.exec('COMMIT');
      response.json({ event });
    } catch (error) {
      if (error instanceof Error && 'errcode' in error && error.errcode === SQLITE_CONSTRAINT_UNIQUE) {
        return response.status(409).json({ error: 'This event code already exists.' });
      }
      throw error;
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  });

  router.post('/:id/book', rateLimit(db, 'booking'), requireEventId, (request: Request, response: Response) => {
    const { status, ...body } = bookTickets(
      db, response.locals.user.id, response.locals.eventId, request.body?.tickets,
      request.get('Idempotency-Key'),
    );
    response.status(status).json(body);
  }, bookingWriteError);

  for (const action of ['verify', 'redeem']) {
    router.post('/:id/tickets/' + action, requireAdmin, requireEventId, (request: Request, response: Response) => {
      const { status, ...body } = scanTicket(
        db, response.locals.eventId, request.body?.code, action === 'redeem' ? response.locals.user.id : undefined,
      );
      response.set('Cache-Control', 'no-store').status(status).json(body);
    }, ticketError);
  }

  router.post('/:id/add-seats', requireAdmin, requireEventId, (request, response) => {
    const id = response.locals.eventId;
    const seats = request.body?.seats;
    if (!Number.isSafeInteger(seats) || seats < 1) {
      return response.status(400).json({ error: 'seats must be a positive whole number.' });
    }

    const event = addSeats.get(seats, id, Number.MAX_SAFE_INTEGER - seats);
    if (event) return response.json({ event });
    if (!findEvent.get(id)) return response.status(404).json({ error: 'Event not found.' });
    response.status(400).json({ error: 'The resulting number of seats is too large.' });
  });

  router.delete('/:id', requireAdmin, requireEventId, (_request, response) => {
    try {
      const { changes } = remove.run(response.locals.eventId);
      if (!changes) return response.status(404).json({ error: 'Event not found.' });
      response.status(204).end();
    } catch (error) {
      if (error instanceof Error && error.message === 'FOREIGN KEY constraint failed') {
        return response.status(409).json({ error: 'Events with booking history cannot be deleted.' });
      }
      throw error;
    }
  });

  function listEvents(search: boolean): RequestHandler {
    return (request, response) => {
      const query = request.query;
      const parsed = parseListOptions(query, 'events');
      if ('error' in parsed) return response.status(400).json(parsed);
      const result = search ? parseFilters(query) : { filters: noFilters };
      if (result.error !== undefined) return response.status(400).json(result);
      const { rows, pagination } = readList(db, parsed.options, {
        fields: eventFields, source: upcoming, bindings: { now: Date.now(), ...result.filters },
      });
      response.json({ events: rows, pagination });
    };
  }

  router.get('/', listEvents(false));
  router.get('/search', listEvents(true));

  return router;
}
