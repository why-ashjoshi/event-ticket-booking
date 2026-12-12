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
