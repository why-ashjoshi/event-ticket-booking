import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jwtVerify } from 'jose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';

const credentials = { email: 'user@example.com', password: ' MyPassword123! ' };
const secret = randomBytes(32).toString('hex');

describe('POST /api/auth/login', () => {
  let directory: string;
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    vi.stubEnv('JWT_SECRET', secret);
    directory = mkdtempSync(join(tmpdir(), 'ticket-login-'));
    db = openDatabase(join(directory, 'test.sqlite'));
    app = createApp(db);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    if (db?.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('authenticates a saved account and signs a 15-minute token for its session', async () => {
    const registered = await request(app).post('/api/auth/register').send(credentials).expect(201);
    db.close();
    db = openDatabase(join(directory, 'test.sqlite'));
    const response = await request(createApp(db)).post('/api/auth/login')
      .send({ ...credentials, email: ' USER@Example.COM ', role: 'admin' })
      .expect(200);

    expect(response.body).toEqual({ token: expect.any(String), user: registered.body.user });
    const { payload } = await jwtVerify(response.body.token, Buffer.from(secret), {
      algorithms: ['HS256'],
      issuer: 'event-ticket-booking',
      audience: 'booking-api',
    });
    expect(payload.sub).toBe(String(registered.body.user.id));
    expect(payload.exp! - payload.iat!).toBe(900);
    expect(payload.sid).toEqual(expect.any(String));
    expect(payload.jti).toEqual(expect.any(String));
    expect(payload).not.toHaveProperty('password');
    expect(payload).not.toHaveProperty('password_hash');
  });

  it('returns the same error for an unknown email and an incorrect password', async () => {
    await request(app).post('/api/auth/register').send(credentials).expect(201);
    const wrong = await request(app).post('/api/auth/login')
      .send({ ...credentials, password: credentials.password.trim() }).expect(401);
    const unknown = await request(app).post('/api/auth/login')
      .send({ ...credentials, email: 'other@example.com' }).expect(401);

    expect(wrong.body).toEqual({ error: 'Invalid email or password.' });
    expect(unknown.body).toEqual(wrong.body);
  });

  it.each([
    ['missing email', { password: 'example' }],
    ['malformed email', { ...credentials, email: 'invalid' }],
    ['missing password', { email: credentials.email }],
    ['blank password', { ...credentials, password: '   ' }],
    ['non-string password', { ...credentials, password: 123 }],
  ] as const)('rejects a %s', async (_reason, body) => {
    const response = await request(app).post('/api/auth/login').send(body).expect(400);
    expect(response.body).toEqual({ error: expect.any(String) });
  });
});
