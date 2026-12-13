import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backfillReferences } from './booking-reference.js';
import { seedDemoEvents } from './demo-events.js';

export function openDatabase(
  filename = process.env.DATABASE_PATH ?? 'data/events.sqlite',
  options: { seedDemoEvents?: boolean } = {},
): DatabaseSync {
  mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename, {
    enableForeignKeyConstraints: true,
    // Allow a competing process to finish a short write before reporting SQLITE_BUSY.
    timeout: 2_000,
  });
  try {
    // SQLite's built-in lower() only handles ASCII.
    db.function('lowercase', { deterministic: true }, value => String(value).toLowerCase());
    // Readers can keep their snapshot while another connection commits a seat change.
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('BEGIN IMMEDIATE');
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    // Early event-only databases also need the user table before waitlist foreign keys are used.
    if (version < 3) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'))
        ) STRICT;
      `);
    }
    if (version < 3) {
      // Retire deleted IDs so a repeated request cannot target a replacement event.
      if (version === 2) db.exec('ALTER TABLE events RENAME TO events_v2');
      db.exec(`
        CREATE TABLE events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          venue TEXT NOT NULL,
          category TEXT NOT NULL,
          starts_at_ms INTEGER NOT NULL,
          price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
          seats_available INTEGER NOT NULL CHECK (seats_available >= 0)
        ) STRICT;
      `);
      if (version === 2) {
        db.exec(`
          INSERT INTO events (id, event_code, name, venue, category, starts_at_ms, price_paise, seats_available)
          SELECT id, event_code, name, venue, category, starts_at_ms, price_paise, seats_available FROM events_v2;
          DROP TABLE events_v2;
        `);
      }
      db.exec(`
        CREATE INDEX events_by_start ON events(starts_at_ms);
        PRAGMA user_version = 3;
      `);
    }
    if (version < 4) {
      db.exec(`
        CREATE TABLE bookings (
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
          tickets INTEGER NOT NULL CHECK (tickets > 0),
          ticket_price_paise INTEGER NOT NULL CHECK (ticket_price_paise >= 0),
          total_price_paise INTEGER GENERATED ALWAYS AS (tickets * ticket_price_paise) STORED,
          booked_at_ms INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled'))
        ) STRICT;
        CREATE INDEX bookings_by_user ON bookings(user_id, booked_at_ms);
        CREATE INDEX bookings_by_event ON bookings(event_id);
        PRAGMA user_version = 4;
      `);
    }
    if (version < 5) {
      db.exec(`
        ALTER TABLE bookings ADD COLUMN idempotency_key TEXT;
        CREATE UNIQUE INDEX bookings_by_request ON bookings(user_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL;
        PRAGMA user_version = 5;
      `);
    }
    if (version < 6) {
      db.exec(`
        CREATE TABLE rate_limits (
          scope TEXT NOT NULL,
          client TEXT NOT NULL,
          hits INTEGER NOT NULL,
          resets_at_ms INTEGER NOT NULL,
          PRIMARY KEY (scope, client)
        ) STRICT, WITHOUT ROWID;
        CREATE INDEX rate_limits_by_reset ON rate_limits(resets_at_ms);
        PRAGMA user_version = 6;
      `);
    }
    if (version < 7) {
      db.exec(`
        ALTER TABLE bookings ADD COLUMN booking_reference TEXT;
        CREATE UNIQUE INDEX bookings_by_reference ON bookings(booking_reference);
      `);
      backfillReferences(db);
      db.exec(`
        CREATE TRIGGER require_booking_reference BEFORE INSERT ON bookings
        WHEN NEW.booking_reference IS NULL OR NEW.booking_reference = ''
        BEGIN SELECT RAISE(ABORT, 'Booking reference is required'); END;

        CREATE TRIGGER keep_booking_reference BEFORE UPDATE OF booking_reference ON bookings
        WHEN NEW.booking_reference IS NOT OLD.booking_reference
        BEGIN SELECT RAISE(ABORT, 'Booking reference cannot change'); END;

        PRAGMA user_version = 7;
      `);
    }
    if (version < 8) {
      db.exec(`
        CREATE TABLE tickets (
          booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
          ticket_number INTEGER NOT NULL CHECK (ticket_number > 0),
          code TEXT NOT NULL UNIQUE,
          redeemed_at_ms INTEGER,
          redeemed_by INTEGER REFERENCES users(id) ON DELETE RESTRICT,
          PRIMARY KEY (booking_id, ticket_number),
          CHECK ((redeemed_at_ms IS NULL) = (redeemed_by IS NULL))
        ) STRICT;
        CREATE INDEX redeemed_by_booking ON tickets(booking_id, ticket_number)
          WHERE redeemed_at_ms IS NOT NULL;
        PRAGMA user_version = 8;
      `);
    }
    if (version < 9) {
      db.exec(`
        CREATE TABLE waitlist (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          tickets INTEGER NOT NULL CHECK (tickets > 0),
          price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
          joined_at_ms INTEGER NOT NULL,
          UNIQUE (user_id, event_id)
        ) STRICT;
        CREATE INDEX waitlist_by_event ON waitlist(event_id, id);
        PRAGMA user_version = 9;
      `);
    }
    if (version < 10) {
      db.exec(`
        CREATE TABLE email_outbox (
          id INTEGER PRIMARY KEY,
          message_key TEXT NOT NULL UNIQUE,
          booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
          kind TEXT NOT NULL CHECK (kind IN ('confirmation', 'cancellation', 'promotion')),
          mode TEXT NOT NULL CHECK (mode IN ('preview', 'smtp')),
          payload TEXT,
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending', 'sending', 'sent', 'previewed', 'failed')),
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at_ms INTEGER NOT NULL,
          available_at_ms INTEGER NOT NULL,
          completed_at_ms INTEGER,
          UNIQUE (booking_id, kind)
        ) STRICT;
        CREATE INDEX email_due ON email_outbox(mode, available_at_ms, id)
          WHERE status IN ('pending', 'sending');
        PRAGMA user_version = 10;
      `);
    }
    if (version < 11) {
      db.exec(`
        CREATE TABLE auth_sessions (
          id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at_ms INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX sessions_by_user ON auth_sessions(user_id);
        CREATE INDEX sessions_by_expiry ON auth_sessions(expires_at_ms);
        CREATE TABLE refresh_tokens (
          token_hash BLOB PRIMARY KEY CHECK (length(token_hash) = 32),
          session_id TEXT NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
          used_at_ms INTEGER
        ) STRICT;
        CREATE INDEX refresh_by_session ON refresh_tokens(session_id);
        CREATE UNIQUE INDEX one_current_refresh ON refresh_tokens(session_id) WHERE used_at_ms IS NULL;
        PRAGMA user_version = 11;
      `);
    }
    // An empty events table can be an intentional admin choice. Only seed on first creation.
    if (version === 0 && options.seedDemoEvents) seedDemoEvents(db);
    db.exec('COMMIT');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Keep synchronous read-modify-write operations under one SQLite writer lock.
export function writeTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}
