import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { referenceFormat } from './booking-reference.js';

export const hoursBeforeStart = 2;
export const hoursAfterStart = 6;
const hour = 3_600_000;

function unavailable(status: unknown, redeemedAt: unknown, start: number, now: number) {
  if (status !== 'confirmed') return 'Booking cancelled.';
  if (redeemedAt != null) return 'Ticket already redeemed.';
  if (now >= start + hoursAfterStart * hour) return 'Check-in has closed.';
}

// Issue only the requested ticket, including for bookings made before QR support.
export function ticketCode(db: DatabaseSync, userId: number, bookingId: number, ticketNumber: number) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare(`
      SELECT b.booking_reference, b.status, e.starts_at_ms, t.redeemed_at_ms, t.code
      FROM bookings b JOIN events e ON e.id = b.event_id
      LEFT JOIN tickets t ON t.booking_id = b.id AND t.ticket_number = ?
      WHERE b.id = ? AND b.user_id = ? AND b.tickets >= ?
    `).get(ticketNumber, bookingId, userId, ticketNumber);
    if (!row) return { status: 404, error: 'Ticket not found.' };
    const error = unavailable(row.status, row.redeemed_at_ms, Number(row.starts_at_ms), Date.now());
    if (error) return { status: 409, error };
    const label = row.booking_reference + '-' + ticketNumber;
    let code = row.code;
    if (typeof code !== 'string') {
      code = `ET1:${row.booking_reference}:${ticketNumber}:${randomBytes(24).toString('base64url')}`;
      db.prepare('INSERT INTO tickets (booking_id, ticket_number, code) VALUES (?, ?, ?)')
        .run(bookingId, ticketNumber, code);
    }
    db.exec('COMMIT');
    return { status: 200, code, label };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}

function validCode(code: unknown): code is string {
  if (typeof code !== 'string' || code.length > 80) return false;
  const [version, reference, ticketNumber, token, extra] = code.split(':');
  return version === 'ET1' && referenceFormat.test(reference) && /^[1-9]\d{0,15}$/.test(ticketNumber)
    && /^[A-Za-z0-9_-]{32}$/.test(token) && extra === undefined;
}

export function scanTicket(db: DatabaseSync, eventId: number, code: unknown, redeemingAdmin?: number) {
  if (!validCode(code)) return { status: 400, error: 'Provide the full scanned ticket code.' };
  const redeem = redeemingAdmin !== undefined;
  // Cancellation takes the same write lock. No check-in can race past a cancelled booking.
  if (redeem) db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare(`
      SELECT b.booking_reference, b.tickets, b.status, e.starts_at_ms, t.ticket_number, t.redeemed_at_ms
      FROM tickets t JOIN bookings b ON b.id = t.booking_id JOIN events e ON e.id = b.event_id
      WHERE t.code = ? AND b.event_id = ?
    `).get(code, eventId);
    if (!row) return { status: 404, error: 'Ticket not found for this event.' };
    const now = Date.now();
    const start = Number(row.starts_at_ms);
    const error = unavailable(row.status, row.redeemed_at_ms, start, now);
    if (error) return { status: 409, error };
    const open = now >= start - hoursBeforeStart * hour;
    if (redeem) {
      if (!open) return { status: 409, error: 'Check-in has not opened yet.' };
      const result = db.prepare(`
        UPDATE tickets SET redeemed_at_ms = ?, redeemed_by = ?
        WHERE code = ? AND redeemed_at_ms IS NULL
      `).run(now, redeemingAdmin, code);
      if (result.changes !== 1) return { status: 409, error: 'Ticket already redeemed.' };
      db.exec('COMMIT');
    }
    return {
      status: 200,
      ticket: {
        eventId, bookingReference: row.booking_reference, ticketNumber: row.ticket_number,
        tickets: row.tickets, canRedeem: open && !redeem, redeemedAt: redeem ? new Date(now).toISOString() : null,
      },
    };
  } finally {
    if (redeem && db.isTransaction) db.exec('ROLLBACK');
  }
}
