import type { DatabaseSync } from 'node:sqlite';
import { recordBooking } from './booking-store.js';
import { writeTransaction } from './database.js';
import { ApiError } from './errors.js';

// IDs give a stable arrival order even when two requests have the same timestamp.
const entries = `
  SELECT w.id, w.event_id AS eventId, e.event_code AS eventCode, e.name, w.tickets,
    w.price_paise / 100.0 AS ticketPrice,
    strftime('%Y-%m-%dT%H:%M:%fZ', w.joined_at_ms / 1000.0, 'unixepoch') AS joinedAt,
    strftime('%Y-%m-%dT%H:%M:%fZ', e.starts_at_ms / 1000.0, 'unixepoch') AS startsAt,
    (SELECT COUNT(*) FROM waitlist q WHERE q.event_id = w.event_id AND q.id <= w.id) AS position
  FROM waitlist w JOIN events e ON e.id = w.event_id
  WHERE w.user_id = ? AND e.starts_at_ms > ?
`;

export function myWaitlist(db: DatabaseSync, userId: number) {
  return db.prepare(entries + ' ORDER BY w.id').all(userId, Date.now());
}

export function joinWaitlist(db: DatabaseSync, userId: number, eventId: number, tickets: unknown) {
  if (typeof tickets !== 'number' || !Number.isSafeInteger(tickets) || tickets < 1) {
    throw new ApiError('BAD_REQUEST', 'tickets must be a positive whole number.');
  }
  return writeTransaction(db, () => {
    const now = Date.now();
    const event = db.prepare(`
      SELECT starts_at_ms, price_paise, seats_available,
        EXISTS(SELECT 1 FROM waitlist WHERE event_id = events.id) AS queued,
        seats_available + (SELECT COALESCE(SUM(tickets), 0) FROM bookings
          WHERE event_id = events.id AND status = 'confirmed') AS capacity
      FROM events WHERE id = ?
    `).get(eventId);
    if (!event) throw new ApiError('NOT_FOUND', 'Event not found.');
    if (Number(event.starts_at_ms) <= now) throw new ApiError('CONFLICT', 'This event has already started.');
    if (event.seats_available && !event.queued) {
      throw new ApiError('CONFLICT', 'Seats are available. Book tickets directly.');
    }
    if (tickets > Math.max(1, Number(event.capacity))) {
      throw new ApiError('CONFLICT', 'The requested group exceeds the event capacity.');
    }
    if (!Number.isSafeInteger(Number(event.price_paise) * tickets)) {
      throw new ApiError('BAD_REQUEST', 'The booking total is too large.');
    }
    if (db.prepare("SELECT 1 FROM bookings WHERE user_id = ? AND event_id = ? AND status = 'confirmed'")
      .get(userId, eventId)) {
      throw new ApiError('CONFLICT', 'You already have a confirmed booking for this event.');
    }
    const inserted = db.prepare(`
      INSERT INTO waitlist (event_id, user_id, tickets, price_paise, joined_at_ms)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, event_id) DO NOTHING
    `).run(eventId, userId, tickets, event.price_paise, now);
    if (!inserted.changes) throw new ApiError('CONFLICT', 'You are already on this waitlist.');
    const entry = db.prepare(entries + ' AND w.event_id = ?').get(userId, now, eventId);
    if (!entry) throw new Error('Missing waitlist entry after insertion.');
    return entry;
  });
}

export function leaveWaitlist(db: DatabaseSync, userId: number, id: number) {
  writeTransaction(db, () => {
    const now = Date.now();
    const entry = db.prepare(`
      DELETE FROM waitlist WHERE id = ? AND user_id = ?
        AND EXISTS (SELECT 1 FROM events WHERE id = waitlist.event_id AND starts_at_ms > ?)
      RETURNING event_id
    `).get(id, userId, now);
    if (!entry) throw new ApiError('NOT_FOUND', 'Waitlist entry not found.');
    fulfillWaitlist(db, Number(entry.event_id), now);
  });
}

// Always run inside the transaction that made seats available or removed an entry.
export function fulfillWaitlist(db: DatabaseSync, eventId: number, now: number) {
  if (!db.isTransaction) throw new Error('Waitlist allocation requires a transaction.');
  const event = db.prepare('SELECT seats_available, starts_at_ms FROM events WHERE id = ?').get(eventId);
  if (!event) throw new Error('Missing event during waitlist allocation.');
  let remaining = Number(event.seats_available);
  if (Number(event.starts_at_ms) <= now) return remaining;
  const head = db.prepare('SELECT * FROM waitlist WHERE event_id = ? ORDER BY id LIMIT 1');
  const remove = db.prepare('DELETE FROM waitlist WHERE id = ?');
  while (remaining > 0) {
    const entry = head.get(eventId);
    if (!entry || Number(entry.tickets) > remaining) break;
    const tickets = Number(entry.tickets);
    recordBooking(db, {
      userId: Number(entry.user_id), eventId, tickets, pricePaise: Number(entry.price_paise), bookedAt: now, source: 'waitlist',
    });
    if (remove.run(entry.id).changes !== 1) throw new Error('Could not remove fulfilled waitlist entry.');
    remaining -= tickets;
  }
  if (remaining !== event.seats_available) {
    const saved = db.prepare('UPDATE events SET seats_available = ? WHERE id = ?').run(remaining, eventId);
    if (saved.changes !== 1) throw new Error('Could not save remaining seats.');
  }
  return remaining;
}
