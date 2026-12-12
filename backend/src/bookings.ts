import type { DatabaseSync } from 'node:sqlite';

const bookingFields = `
  bookings.id AS id, user_id AS userId, event_id AS eventId, tickets,
  ticket_price_paise / 100.0 AS ticketPrice, total_price_paise / 100.0 AS totalPrice,
  strftime('%Y-%m-%dT%H:%M:%fZ', booked_at_ms / 1000.0, 'unixepoch') AS bookedAt, status
`;

export function listBookings(db: DatabaseSync, userId: number) {
  const rows = db.prepare(`
    SELECT ${bookingFields}, event_code AS eventCode, name, venue, category,
      strftime('%Y-%m-%dT%H:%M:%fZ', starts_at_ms / 1000.0, 'unixepoch') AS startsAt,
      (status = 'confirmed' AND starts_at_ms > ?) AS canCancel
    FROM bookings JOIN events ON events.id = bookings.event_id
    WHERE user_id = ?
    ORDER BY booked_at_ms DESC, bookings.id DESC
  `).all(Date.now(), userId);
  return rows.map(({ eventCode, name, venue, category, startsAt, canCancel, ...booking }) => ({
    ...booking,
    event: { eventCode, name, venue, category, startsAt },
    canCancel: Boolean(canCancel),
  }));
}

export function cancelBooking(db: DatabaseSync, userId: number, bookingId: number) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const booking = db.prepare(`
      UPDATE bookings SET status = 'cancelled'
      WHERE id = ? AND user_id = ? AND status = 'confirmed'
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
      RETURNING ${bookingFields}
    `).get(userId, eventId, tickets, price, bookedAt);
    if (!booking) throw new Error('Booking insert did not return a record.');
    db.exec('COMMIT');
    return { status: 201, booking, seatsAvailable: event.seats_available };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}
