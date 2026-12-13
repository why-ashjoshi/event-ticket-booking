import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { sessionToken } from './session-token.js';

describe('API rate limits', () => {
  const start = Date.parse('2030-05-20T12:00:13.500Z');
  const secret = randomBytes(32).toString('hex');
  let directory: string;
  let filename: string;
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    vi.stubEnv('JWT_SECRET', secret);
    directory = mkdtempSync(join(tmpdir(), 'ticket-limits-'));
    filename = join(directory, 'test.sqlite');
    db = openDatabase(filename);
    app = createApp(db);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    if (db?.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('limits registration before creating an account and keeps login independent', async () => {
    const register = () => request(app).post('/api/auth/register');
    for (let i = 0; i < 5; i++) await register().send({}).expect(400);
    await register().send({ email: 'user@example.com', password: 'TestPassword123!' })
      .expect(429).expect('RateLimit-Limit', '5').expect('Retry-After', '60');
    expect(db.prepare('SELECT id FROM users').all()).toEqual([]);
    await request(app).post('/api/auth/login').send({}).expect(400)
      .expect('RateLimit-Limit', '10').expect('RateLimit-Remaining', '9');
  });

  it('counts login attempts by connection IP and resets exactly one minute after the first', async () => {
    const login = () => request(app).post('/api/auth/login').send({});
    for (let i = 0; i < 10; i++) await login().expect(400);
    vi.setSystemTime(start + 10_400);
    const blocked = await login().set('X-Forwarded-For', '192.0.2.17').expect(429)
      .expect('X-Error-Code', 'RATE_LIMITED')
      .expect('RateLimit-Remaining', '0').expect('RateLimit-Reset', '50')
      .expect('Retry-After', '50').expect('Cache-Control', 'no-store');
    expect(blocked.body).toEqual({ error: expect.stringMatching(/too many requests/i) });
    vi.setSystemTime(start + 59_999);
    await login().expect(429).expect('Retry-After', '1');
    vi.setSystemTime(start + 60_000);
    await login().expect(400).expect('RateLimit-Remaining', '9').expect('RateLimit-Reset', '60');
  });

  it('expires independent windows even between cleanup runs and removes inactive clients', async () => {
    await request(app).post('/api/auth/register').send({}).expect(400);
    vi.setSystemTime(start + 30_000);
    const login = () => request(app).post('/api/auth/login').send({});
    await login().expect(400);
    vi.setSystemTime(start + 60_000);
    await login().expect(400).expect('RateLimit-Remaining', '8').expect('RateLimit-Reset', '30');
    expect(db.prepare("SELECT 1 FROM rate_limits WHERE scope = 'register'").get()).toBeUndefined();
    vi.setSystemTime(start + 90_000);
    await login().expect(400).expect('RateLimit-Remaining', '9').expect('RateLimit-Reset', '60');
  });

  it('returns a temporary service error when the counter is locked and recovers after release', async () => {
    db.exec('PRAGMA busy_timeout = 20');
    const writer = openDatabase(filename);
    try {
      writer.exec('BEGIN IMMEDIATE');
      await request(app).get('/api/events').expect(503).expect('Retry-After', '1')
        .expect('X-Error-Code', 'DATABASE_BUSY').expect('Cache-Control', 'no-store');
    } finally {
      writer.close();
    }
    await request(app).get('/api/events').expect(401).expect('RateLimit-Remaining', '99');
  });

  it('shares the final login slot between two API instances and across restarts', async () => {
    const second = openDatabase(filename);
    try {
      const otherApp = createApp(second);
      for (let i = 0; i < 9; i++) await request(app).post('/api/auth/login').send({}).expect(400);
      const pair = await Promise.all([app, otherApp].map(api => request(api).post('/api/auth/login').send({})));
      expect(pair.map(result => result.status).sort()).toEqual([400, 429]);
    } finally {
      second.close();
    }
    db.close();
    db = openDatabase(filename);
    await request(createApp(db)).post('/api/auth/login').send({}).expect(429);
  });

  it('counts all API routes together before authentication but keeps health checks available', async () => {
    await request(app).get('/api/health').expect(200);
    await request(app).post('/api/auth/login').send({}).expect(400);
    for (let i = 0; i < 99; i++) await request(app).get('/api/events').expect(401);
    await request(app).get('/api/bookings/me').expect(429)
      .expect('RateLimit-Limit', '100').expect('RateLimit-Remaining', '0').expect('Retry-After', '60');
    await request(app).get('/api/health').expect(200, { status: 'ok' });
    vi.setSystemTime(start + 60_000);
    await request(app).get('/api/events').expect(401).expect('RateLimit-Remaining', '99');
  });

  it('limits purchases per buyer across events and allows a blocked checkout to retry safely', async () => {
    db.exec(`
      INSERT INTO users (id, email, password_hash) VALUES
        (1, 'buyer@example.com', 'unused'), (2, 'other@example.com', 'unused');
      INSERT INTO events (event_code, name, venue, category, starts_at_ms, price_paise, seats_available)
        VALUES ('ONE', 'Concert', 'Pune', 'music', 2000000000000, 10000, 3),
               ('TWO', 'Musical', 'Mumbai', 'music', 2000000000000, 10000, 3);
    `);
    const buyer = 'Bearer ' + await sessionToken(db, 1, Buffer.from(secret));
    const other = 'Bearer ' + await sessionToken(db, 2, Buffer.from(secret));
    const book = (id: number, token: string) => request(app).post('/api/events/' + id + '/book')
      .set('Authorization', token).set('Idempotency-Key', 'checkout-' + id).send({ tickets: 1 });
    await book(1, buyer).expect(201);
    for (let i = 0; i < 9; i++) await book(1, buyer).expect(200);
    await book(2, buyer).expect(429).expect('RateLimit-Limit', '10');
    await request(app).get('/api/bookings/me').set('Authorization', buyer).expect(200);
    const purchase = await book(2, other).expect(201);
    expect(purchase.body.seatsAvailable).toBe(2);
    vi.setSystemTime(start + 60_000);
    const retried = await book(2, buyer).expect(201);
    expect(retried.body.seatsAvailable).toBe(1);
    await book(2, buyer).expect(200, retried.body);
  });
});
