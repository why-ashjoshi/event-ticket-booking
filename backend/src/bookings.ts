import type { DatabaseSync } from 'node:sqlite';
import { allocateReference } from './booking-reference.js';
import { readList, type ListOptions } from './pagination.js';

const bookingFields = `
  bookings.id AS id, booking_reference AS bookingReference, user_id AS userId, event_id AS eventId, tickets,
  ticket_price_paise / 100.0 AS ticketPrice, total_price_paise / 100.0 AS totalPrice,
  strftime('%Y-%m-%dT%H:%M:%fZ', booked_at_ms / 1000.0, 'unixepoch') AS bookedAt, status
`;

export function listBookings(db: DatabaseSync, userId: number, options: ListOptions, reference?: string) {
  const now = Date.now();
  const { rows, pagination } = readList(db, options, {
    fields: `${bookingFields}, event_code AS eventCode, name, venue, category, starts_at_ms AS start,
      (SELECT json_group_array(ticket_number ORDER BY ticket_number)
       FROM tickets WHERE booking_id = bookings.id AND redeemed_at_ms IS NOT NULL) AS redeemed`,
    source: 'FROM bookings JOIN events ON events.id = bookings.event_id WHERE user_id = :userId'
      + (reference ? ' AND booking_reference = :reference' : ''),
    bindings: reference ? { userId, reference } : { userId },
  });
  const bookings = rows.map(({ eventCode, name, venue, category, start, redeemed, ...booking }) => {
    const redeemedTickets: number[] = JSON.parse(String(redeemed));
    return {
      ...booking, redeemedTickets,
      event: { eventCode, name, venue, category, startsAt: new Date(Number(start)).toISOString() },
      canCancel: booking.status === 'confirmed' && Number(start) > now && redeemedTickets.length === 0,
    };
  });
  return { bookings, pagination };
}

export function cancelBooking(db: DatabaseSync, userId: number, bookingId: number) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const booking = db.prepare(`
      UPDATE bookings SET status = 'cancelled'
      WHERE id = ? AND user_id = ? AND status = 'confirmed'
        AND NOT EXISTS (
          SELECT 1 FROM tickets WHERE booking_id = bookings.id AND redeemed_at_ms IS NOT NULL
        )
        AND EXISTS (
          SELECT 1 FROM events WHERE events.id = bookings.event_id AND starts_at_ms > ?
        )
      RETURNING ${bookingFields}
    `).get(bookingId, userId, Date.now());

    if (!booking) {
      const owned = db.prepare('SELECT status FROM bookings WHERE id = ? AND user_id = ?')
        .get(bookingId, userId);
      if (!owned) return { status: 404, error: 'Booking not found.' };
      if (owned.status === 'cancelled') return { status: 409, error: 'Booking already cancelled.' };
      if (db.prepare('SELECT 1 FROM tickets WHERE booking_id = ? AND redeemed_at_ms IS NOT NULL').get(bookingId)) {
        return { status: 409, error: 'A ticket in this booking has already been redeemed.' };
      }
      return { status: 409, error: 'This event has already started.' };
    }

    const event = db.prepare(`
      UPDATE events SET seats_available = seats_available + ?
      WHERE id = ? AND seats_available <= ?
      RETURNING seats_available
    `).get(booking.tickets, booking.eventId, Number.MAX_SAFE_INTEGER - Number(booking.tickets));
    if (!event) return { status: 409, error: 'Could not restore the booking seats.' };
    db.exec('COMMIT');
    return { status: 200, booking, seatsAvailable: event.seats_available };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}

function allocationFailure(db: DatabaseSync, eventId: number, bookedAt: number) {
  const existing = db.prepare('SELECT starts_at_ms FROM events WHERE id = ?').get(eventId);
  if (!existing) return { status: 404, error: 'Event not found.' };
  if (Number(existing.starts_at_ms) <= bookedAt) {
    return { status: 409, error: 'This event has already started.' };
  }
  return { status: 409, error: 'Not enough seats are available.' };
}

function findPurchase(db: DatabaseSync, userId: number, key: string) {
  return db.prepare(`
    SELECT ${bookingFields}, events.seats_available AS seatsAvailable
    FROM bookings JOIN events ON events.id = bookings.event_id
    WHERE bookings.user_id = ? AND bookings.idempotency_key = ?
  `).get(userId, key);
}

export function bookTickets(
  db: DatabaseSync, userId: number, eventId: number, tickets: unknown, idempotencyKey?: string,
) {
  if (typeof tickets !== 'number' || !Number.isSafeInteger(tickets) || tickets < 1) {
    return { status: 400, error: 'tickets must be a positive whole number.' };
  }
  if (idempotencyKey !== undefined && !/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) {
    return { status: 400, error: 'Idempotency-Key must contain 1–128 letters, digits or . _ : - characters.' };
  }

  // Check retries under the same write lock as allocation, even if the event has since sold out.
  db.exec('BEGIN IMMEDIATE');
  try {
    if (idempotencyKey !== undefined) {
      const previous = findPurchase(db, userId, idempotencyKey);
      if (previous) {
        if (previous.eventId !== eventId || previous.tickets !== tickets) {
          return { status: 409, error: 'Idempotency-Key already used for a different booking request.' };
        }
        const { seatsAvailable, ...booking } = previous;
        return { status: 200, booking, seatsAvailable };
      }
    }

    const bookedAt = Date.now();
    const event = db.prepare(`
      UPDATE events SET seats_available = seats_available - ?
      WHERE id = ? AND starts_at_ms > ? AND seats_available >= ?
      RETURNING seats_available, price_paise
    `).get(tickets, eventId, bookedAt, tickets);

    if (!event) return allocationFailure(db, eventId, bookedAt);

    const price = Number(event.price_paise);
    if (!Number.isSafeInteger(price * tickets)) {
      return { status: 400, error: 'The booking total is too large.' };
    }
    const reference = allocateReference(db);
    const booking = db.prepare(`
      INSERT INTO bookings (user_id, event_id, tickets, ticket_price_paise, booked_at_ms, idempotency_key, booking_reference)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      RETURNING ${bookingFields}
    `).get(userId, eventId, tickets, price, bookedAt, idempotencyKey ?? null, reference);
    if (!booking) throw new Error('Booking insert did not return a record.');
    db.exec('COMMIT');
    return { status: 201, booking, seatsAvailable: event.seats_available };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}
