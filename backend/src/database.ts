import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(filename = process.env.DATABASE_PATH ?? 'data/events.sqlite'): DatabaseSync {
  mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename, { enableForeignKeyConstraints: true });
  try {
    // SQLite's built-in lower() only handles ASCII.
    db.function('lowercase', { deterministic: true }, value => String(value).toLowerCase());
    db.exec('BEGIN IMMEDIATE');
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (version === 0) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'))
        ) STRICT;
      `);
    }
    if (version < 2) {
      db.exec(`
        CREATE TABLE events (
          id INTEGER PRIMARY KEY,
          event_code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          venue TEXT NOT NULL,
          category TEXT NOT NULL,
          starts_at_ms INTEGER NOT NULL,
          price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
          seats_available INTEGER NOT NULL CHECK (seats_available >= 0)
        ) STRICT;
        CREATE INDEX events_by_start ON events(starts_at_ms);
        PRAGMA user_version = 2;
      `);
    }
    db.exec('COMMIT');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
