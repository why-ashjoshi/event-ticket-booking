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
