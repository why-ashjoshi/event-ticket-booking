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
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'ticket-booking-'));
    filename = join(directory, 'test.sqlite');
    db = openDatabase(filename);
    app = createApp(db);
  });

  afterEach(() => {
    if (db?.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('registers a new user with the default user role', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({
        email: 'yash@example.com',
        password: 'TestPassword123!',
      });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      user: {
        id: expect.any(Number),
        email: 'yash@example.com',
        role: 'user',
      },
    });
  });

  it('persists the account with a salted password hash across restarts', async () => {
    const password = 'SameTestPassword123!';
    for (const email of ['first@example.com', 'second@example.com']) {
      await request(app).post('/api/auth/register').send({ email, password }).expect(201);
    }

    db.close();
    db = openDatabase(filename);
    const users = db.prepare('SELECT email, role, password_hash FROM users ORDER BY email').all();
    expect(users.map(user => user.email)).toEqual(['first@example.com', 'second@example.com']);
    for (const user of users) {
      expect(user.role).toBe('user');
      expect(user.password_hash).toEqual(expect.any(String));
      expect(user.password_hash).not.toContain(password);
    }
    expect(users[0].password_hash).not.toBe(users[1].password_hash);
  });

  it('rejects a duplicate email even when casing or outer spaces differ', async () => {
    const password = 'ExamplePassword123!';
    const first = await request(app).post('/api/auth/register')
      .send({ email: 'user@example.com', password }).expect(201);
    const duplicate = await request(app).post('/api/auth/register')
      .send({ email: ' USER@Example.com ', password });

    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toMatch(/already registered/i);
    expect(db.prepare('SELECT id, email, role FROM users').all()).toEqual([first.body.user]);
  });

  it.each([
    ['a malformed email', { email: 'invalid', password: 'ExamplePassword123!' }],
    ['a numeric email', { email: 42, password: 'ExamplePassword123!' }],
    ['a blank password', { email: 'user@example.com', password: '   ' }],
    ['a numeric password', { email: 'user@example.com', password: 12345678 }],
    ['a missing password', { email: 'user@example.com' }],
    ['a missing email', { password: 'ExamplePassword123!' }],
    ['an admin role', { email: 'user@example.com', password: 'ExamplePassword123!', role: 'admin' }],
  ] as const)('rejects %s without creating an account', async (_reason, payload) => {
    const response = await request(app).post('/api/auth/register').send(payload);
    expect(response.status).toBe(400);
    expect(response.body.error).toEqual(expect.any(String));
    expect(db.prepare('SELECT id FROM users').all()).toEqual([]);
  });
});
