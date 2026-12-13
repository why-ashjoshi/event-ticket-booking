import type { DatabaseSync } from 'node:sqlite';
import { allocateReference } from './booking-reference.js';
import { queueEmail } from './email/outbox.js';

export const bookingFields = `
  bookings.id AS id, booking_reference AS bookingReference, user_id AS userId, event_id AS eventId, tickets,
  ticket_price_paise / 100.0 AS ticketPrice, total_price_paise / 100.0 AS totalPrice,
  strftime('%Y-%m-%dT%H:%M:%fZ', booked_at_ms / 1000.0, 'unixepoch') AS bookedAt, status
`;

type Purchase = {
  userId: number;
  eventId: number;
  tickets: number;
  pricePaise: number;
  bookedAt: number;
  idempotencyKey?: string;
  source: 'checkout' | 'waitlist';
};

// Checkout and waitlist fulfillment both hold the seat allocation transaction.
export function recordBooking(db: DatabaseSync, purchase: Purchase) {
  const { userId, eventId, tickets, pricePaise, bookedAt, idempotencyKey } = purchase;
  const booking = db.prepare(`
    INSERT INTO bookings (user_id, event_id, tickets, ticket_price_paise, booked_at_ms, idempotency_key, booking_reference)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    RETURNING ${bookingFields}
  `).get(userId, eventId, tickets, pricePaise, bookedAt, idempotencyKey ?? null, allocateReference(db));
  if (!booking) throw new Error('Booking insert did not return a record.');
  queueEmail(db, Number(booking.id), purchase.source === 'waitlist' ? 'promotion' : 'confirmation', bookedAt);
  return booking;
}
