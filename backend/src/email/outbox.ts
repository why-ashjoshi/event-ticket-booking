import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type EmailKind = 'confirmation' | 'cancellation' | 'promotion';

export function emailMode(env: NodeJS.ProcessEnv = process.env) {
  const mode = env.EMAIL_MODE ?? 'preview';
  if (mode !== 'preview' && mode !== 'smtp') throw new Error('EMAIL_MODE must be preview or smtp.');
  return mode;
}

// Snapshot the account and event inside the purchase transaction. No network calls here.
export function queueEmail(db: DatabaseSync, bookingId: number, kind: EmailKind, now: number) {
  if (!db.isTransaction) throw new Error('Email must be queued inside a transaction.');
  const inserted = db.prepare(`
    INSERT INTO email_outbox (message_key, booking_id, kind, mode, payload, created_at_ms, available_at_ms)
    SELECT ?, b.id, ?, ?, json_object(
      'recipient', u.email, 'reference', b.booking_reference, 'eventName', e.name, 'venue', e.venue,
      'startsAt', strftime('%Y-%m-%dT%H:%M:%fZ', e.starts_at_ms / 1000.0, 'unixepoch'),
      'tickets', b.tickets, 'totalPaise', b.total_price_paise
    ), ?, ?
    FROM bookings b JOIN users u ON u.id = b.user_id JOIN events e ON e.id = b.event_id
    WHERE b.id = ?
  `).run(randomUUID(), kind, emailMode(), now, now, bookingId);
  if (inserted.changes !== 1) throw new Error('Could not queue the booking email.');
}
