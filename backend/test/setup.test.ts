import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
