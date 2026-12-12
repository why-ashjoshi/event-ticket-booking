import type { DatabaseSync } from 'node:sqlite';

function allocationFailure(db: DatabaseSync, eventId: number, bookedAt: number) {
  const existing = db.prepare('SELECT starts_at_ms FROM events WHERE id = ?').get(eventId);
  if (!existing) return { status: 404, error: 'Event not found.' };
  if (Number(existing.starts_at_ms) <= bookedAt) {
    return { status: 409, error: 'This event has already started.' };
  }
  return { status: 409, error: 'Not enough seats are available.' };
}

export function bookTickets(db: DatabaseSync, userId: number, eventId: number, tickets: unknown) {
  if (typeof tickets !== 'number' || !Number.isSafeInteger(tickets) || tickets < 1) {
    return { status: 400, error: 'tickets must be a positive whole number.' };
  }

  // Acquire the write lock before checking the clock, availability and current price.
  db.exec('BEGIN IMMEDIATE');
  try {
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
    const booking = db.prepare(`
      INSERT INTO bookings (user_id, event_id, tickets, ticket_price_paise, booked_at_ms)
      VALUES (?, ?, ?, ?, ?)
      RETURNING id, user_id AS userId, event_id AS eventId, tickets,
        ticket_price_paise / 100.0 AS ticketPrice, total_price_paise / 100.0 AS totalPrice,
        strftime('%Y-%m-%dT%H:%M:%fZ', booked_at_ms / 1000.0, 'unixepoch') AS bookedAt, status
    `).get(userId, eventId, tickets, price, bookedAt);
    if (!booking) throw new Error('Booking insert did not return a record.');
    db.exec('COMMIT');
    return { status: 201, booking, seatsAvailable: event.seats_available };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}
