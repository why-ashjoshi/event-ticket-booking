import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';

describe('backend setup', () => {
  let directory: string;
  let filename: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'ticket-booking-'));
    filename = join(directory, 'data', 'test.sqlite');
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it('serves a health check with a working database', async () => {
    const db = openDatabase(filename);
    try {
      const response = await request(createApp(db)).get('/api/health');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok' });
    } finally {
      db.close();
    }
  });

  it('upgrades an existing version 1 database without losing user data', () => {
    const legacyFile = join(directory, 'legacy.sqlite');
    const legacy = new DatabaseSync(legacyFile);
    try {
      legacy.exec(`
        CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password_hash TEXT, role TEXT);
        INSERT INTO users VALUES (1, 'admin@example.com', 'original-hash', 'admin');
        PRAGMA user_version = 1;
      `);
    } finally {
      legacy.close();
    }
    const upgraded = openDatabase(legacyFile);
    try {
      expect(upgraded.prepare('SELECT * FROM users').get()).toEqual({
        id: 1, email: 'admin@example.com', password_hash: 'original-hash', role: 'admin',
      });
      expect(upgraded.prepare('SELECT * FROM events').all()).toEqual([]);
    } finally {
      upgraded.close();
    }
  });

  it('keeps existing event IDs and data when upgrading version 2 and retiring deleted IDs', () => {
    const legacyFile = join(directory, 'events-v2.sqlite');
    const legacy = new DatabaseSync(legacyFile);
    try {
      legacy.exec(`
        CREATE TABLE events (
          id INTEGER PRIMARY KEY, event_code TEXT UNIQUE, name TEXT, venue TEXT, category TEXT,
          starts_at_ms INTEGER, price_paise INTEGER, seats_available INTEGER
        ) STRICT;
        CREATE INDEX events_by_start ON events(starts_at_ms);
        INSERT INTO events VALUES (42, 'LIVE', 'Gig', 'Hall', 'concert', 1900000000000, 10025, 8);
        PRAGMA user_version = 2;
      `);
    } finally {
      legacy.close();
    }
    const upgraded = openDatabase(legacyFile);
    try {
      expect(upgraded.prepare('SELECT * FROM events').get()).toEqual({
        id: 42, event_code: 'LIVE', name: 'Gig', venue: 'Hall', category: 'concert',
        starts_at_ms: 1900000000000, price_paise: 10025, seats_available: 8,
      });
      upgraded.exec("DELETE FROM events WHERE id = 42");
      const next = upgraded.prepare(`
        INSERT INTO events VALUES (NULL, 'NEW', 'Play', 'Hall', 'theatre', 1900000000000, 0, 5)
        RETURNING id
      `).get();
      expect(next?.id).toBe(43);
    } finally {
      upgraded.close();
    }
  });

  it('backfills distinct, persistent references on confirmed and cancelled version 6 bookings', () => {
    const path = join(directory, 'bookings-v6.sqlite');
    const legacy = new DatabaseSync(path);
    try {
      legacy.exec(`
        CREATE TABLE bookings (
          id INTEGER PRIMARY KEY, user_id INTEGER, event_id INTEGER, tickets INTEGER,
          ticket_price_paise INTEGER, total_price_paise INTEGER GENERATED ALWAYS AS (tickets * ticket_price_paise) STORED,
          booked_at_ms INTEGER, status TEXT, idempotency_key TEXT
        ) STRICT;
        INSERT INTO bookings VALUES (7, 1, 2, 2, 12550, 123, 'confirmed', 'checkout-1');
        INSERT INTO bookings VALUES (31, 1, 2, 1, 12550, 456, 'cancelled', NULL);
        PRAGMA user_version = 6;
      `);
    } finally {
      legacy.close();
    }
    const read = () => {
      const db = openDatabase(path);
      try {
        return db.prepare('SELECT * FROM bookings ORDER BY id').all();
      } finally {
        db.close();
      }
    };
    const rows = read();
    expect(rows).toMatchObject([
      { id: 7, total_price_paise: 25100, status: 'confirmed', idempotency_key: 'checkout-1' },
      { id: 31, total_price_paise: 12550, status: 'cancelled', idempotency_key: null },
    ]);
    for (const row of rows) expect(row.booking_reference).toMatch(/^BK(?:-[A-HJ-NP-Z2-9]{4}){3}$/);
    expect(rows[0].booking_reference).not.toBe(rows[1].booking_reference);
    expect(read()).toEqual(rows);
  });

  it('retains committed data when the database file is reopened', () => {
    const writer = openDatabase(filename);
    try {
      writer.exec("CREATE TABLE probe (value TEXT); INSERT INTO probe VALUES ('saved')");
    } finally {
      writer.close();
    }

    const reader = openDatabase(filename);
    try {
      expect(reader.prepare('SELECT value FROM probe').get()).toEqual({ value: 'saved' });
    } finally {
      reader.close();
    }
  });
});
