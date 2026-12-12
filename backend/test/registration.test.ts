import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';

describe('User registration', () => {
  let directory: string;
  let filename: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'ticket-booking-'));
    filename = join(directory, 'test.sqlite');
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it('registers a new user with the default user role', async () => {
    const db = openDatabase(filename);

    try {
      const app = createApp(db);

      const response = await request(app)
        .post('/api/auth/register')
        .send({
          email: 'yash@example.com',
          password: 'TestPassword123!',
        });

      expect(response.status).toBe(201);
      expect(response.body.user.role).toBe('user');
    } finally {
      db.close();
    }
  });
});
