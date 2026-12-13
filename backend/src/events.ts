import type { DatabaseSync } from 'node:sqlite';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { requireAdmin } from './authentication.js';
import { writeTransaction } from './database.js';
import { ApiError, errorHandler, sendResult } from './errors.js';
import { eventFilterSql } from './event-filter.js';
import { bookTickets } from './bookings.js';
import { noFilters, parseFilters, validateEvent } from './event-input.js';
import { parseListOptions, readList } from './pagination.js';
import { rateLimit } from './rate-limit.js';
import { scanTicket } from './tickets.js';
import { fulfillWaitlist, joinWaitlist } from './waitlist.js';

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
    throw new ApiError('BAD_REQUEST', 'Invalid event ID.');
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
  const upcoming = `FROM events WHERE starts_at_ms > :now AND ${eventFilterSql}`;

  router.post('/', requireAdmin, (request, response) => {
    const input = validateEvent(request.body ?? {});
    if (input.error !== undefined) throw new ApiError('BAD_REQUEST', input.error);
    const event = insert.get(
      input.eventCode, input.name, input.venue, input.category,
      input.startsAt, input.paise, input.seatsAvailable,
    );
    if (!event) {
      throw new ApiError('CONFLICT', 'This event code already exists.');
    }
    response.status(201).json({ event });
  });

  router.put('/:id', requireAdmin, requireEventId, (request, response) => {
    const id = response.locals.eventId;
    const changes = request.body ?? {};
    if (!editableFields.some(field => Object.hasOwn(changes, field))) {
      throw new ApiError('BAD_REQUEST', 'Supply at least one event field.');
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const current = findEvent.get(id);
      if (!current) throw new ApiError('NOT_FOUND', 'Event not found.');
      const input = validateEvent({ ...current, ...changes });
      if (input.error !== undefined) throw new ApiError('BAD_REQUEST', input.error);
      if (input.seatsAvailable !== current.seatsAvailable) {
        throw new ApiError('CONFLICT', 'Seat count differs. Refresh the event and use add-seats to increase availability.');
      }
      // Rescheduling a past event must never reactivate expired requests.
      const now = Date.now();
      if (Date.parse(String(current.startsAt)) <= now || input.startsAt <= now) {
        db.prepare('DELETE FROM waitlist WHERE event_id = ?').run(id);
      }
      const event = update.get(
        input.eventCode, input.name, input.venue, input.category, input.startsAt, input.paise, id,
      );
      db.exec('COMMIT');
      response.json({ event });
    } catch (error) {
      if (error instanceof Error && 'errcode' in error && error.errcode === SQLITE_CONSTRAINT_UNIQUE) {
        throw new ApiError('CONFLICT', 'This event code already exists.');
      }
      throw error;
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  });

  router.post('/:id/waitlist', requireEventId, (request, response) => {
    const entry = joinWaitlist(db, response.locals.user.id, response.locals.eventId, request.body?.tickets);
    response.set('Cache-Control', 'no-store').status(201).json({ entry });
  });

  router.post('/:id/book', rateLimit(db, 'booking'), requireEventId, (request: Request, response: Response) => {
    const result = bookTickets(
      db, response.locals.user.id, response.locals.eventId, request.body?.tickets,
      request.get('Idempotency-Key'),
    );
    sendResult(response, result);
  }, errorHandler('BOOKING_FAILED'));

  for (const action of ['verify', 'redeem']) {
    router.post('/:id/tickets/' + action, requireAdmin, requireEventId, (request: Request, response: Response) => {
      const result = scanTicket(
        db, response.locals.eventId, request.body?.code, action === 'redeem' ? response.locals.user.id : undefined,
      );
      response.set('Cache-Control', 'no-store');
      sendResult(response, result);
    }, errorHandler('TICKET_FAILED'));
  }

  router.post('/:id/add-seats', requireAdmin, requireEventId, (request, response) => {
    const id = response.locals.eventId;
    const seats = request.body?.seats;
    if (!Number.isSafeInteger(seats) || seats < 1) {
      throw new ApiError('BAD_REQUEST', 'seats must be a positive whole number.');
    }

    const event = writeTransaction(db, () => {
      const updated = addSeats.get(seats, id, Number.MAX_SAFE_INTEGER - seats);
      if (!updated) {
        if (!findEvent.get(id)) throw new ApiError('NOT_FOUND', 'Event not found.');
        throw new ApiError('BAD_REQUEST', 'The resulting number of seats is too large.');
      }
      const seatsAvailable = fulfillWaitlist(db, id, Date.now());
      return { ...updated, seatsAvailable };
    });
    response.json({ event });
  });

  router.delete('/:id', requireAdmin, requireEventId, (_request, response) => {
    try {
      const { changes } = remove.run(response.locals.eventId);
      if (!changes) throw new ApiError('NOT_FOUND', 'Event not found.');
      response.status(204).end();
    } catch (error) {
      if (error instanceof Error && error.message === 'FOREIGN KEY constraint failed') {
        throw new ApiError('CONFLICT', 'Events with booking history cannot be deleted.');
      }
      throw error;
    }
  });

  function listEvents(search: boolean): RequestHandler {
    return (request, response) => {
      const query = request.query;
      const parsed = parseListOptions(query, 'events');
      if ('error' in parsed) throw new ApiError('BAD_REQUEST', parsed.error);
      const result = search ? parseFilters(query) : { filters: noFilters };
      if (result.error !== undefined) throw new ApiError('BAD_REQUEST', result.error);
      const { rows, pagination } = readList(db, parsed.options, {
        fields: eventFields + ', EXISTS(SELECT 1 FROM waitlist WHERE event_id = events.id) AS queued',
        source: upcoming, bindings: { now: Date.now(), ...result.filters },
      });
      const events = rows.map(({ queued, ...event }) => queued ? { ...event, waitlistOnly: true } : event);
      response.json({ events, pagination });
    };
  }

  router.get('/', listEvents(false));
  router.get('/search', listEvents(true));

  return router;
}
