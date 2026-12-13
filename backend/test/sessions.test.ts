import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeJwt, SignJWT } from 'jose';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { hashPassword } from '../src/password.js';

const secret = randomBytes(32).toString('hex');
const start = Date.parse('2030-05-20T12:00:00Z');
const week = 7 * 24 * 3600_000;
const credentials = { email: 'member@example.com', password: 'ExamplePassword123!' };

function cookie(reply: request.Response) {
  const header = reply.get('Set-Cookie')?.[0];
  expect(header).toMatch(/^refreshToken=[A-Za-z0-9_-]{43};/);
  return header!.split(';')[0];
}

describe('Refresh tokens and logout', () => {
  let directory: string, file: string, hash: string;
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;
  beforeAll(async () => { hash = await hashPassword(credentials.password); });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    vi.stubEnv('JWT_SECRET', secret);
    directory = mkdtempSync(join(tmpdir(), 'ticket-session-'));
    file = join(directory, 'test.sqlite');
    db = openDatabase(file);
    db.prepare('INSERT INTO users (id,email,password_hash) VALUES (1,?,?),(2,?,?)')
      .run(credentials.email, hash, 'other@example.com', hash);
    app = createApp(db);
  });
  afterEach(() => {
    if (db.isOpen) db.close();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  });

  const login = (email = credentials.email) =>
    request(app).post('/api/auth/login').send({ ...credentials, email }).expect(200);
  const refresh = (value: string) => request(app).post('/api/auth/refresh').set('Cookie', value);
  const access = (token: string) => request(app).get('/api/events').set('Authorization', 'Bearer ' + token);
  const logout = () => request(app).post('/api/auth/logout');

  it('keeps refresh credentials in a scoped HttpOnly cookie and stores only a digest', async () => {
    const reply = await login().expect('Cache-Control', 'no-store');
    const raw = cookie(reply).split('=')[1];
    const header = reply.get('Set-Cookie')![0];
    for (const flag of ['HttpOnly', 'SameSite=Strict', 'Path=/api/auth', 'Max-Age=604800']) {
      expect(header).toContain(flag);
    }
    expect(header).not.toMatch(/Domain=/i);
    expect(Object.keys(reply.body).sort()).toEqual(['token', 'user']);
    expect(JSON.stringify(decodeJwt(reply.body.token))).not.toContain(raw);
    const row = db.prepare('SELECT * FROM refresh_tokens').get()!;
    expect(Buffer.from(row.token_hash as Uint8Array)).toEqual(createHash('sha256').update(raw).digest());
    expect(JSON.stringify(row)).not.toContain(raw);
    await request(app).get('/api/events').set('Cookie', cookie(reply)).expect(401);
    await access(raw).expect(401);
  });

  it('sets Secure on login, rotation and cookie deletion in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    app = createApp(db);
    const initial = await login().expect('Set-Cookie', /; Secure/);
    const next = await refresh(cookie(initial)).expect(200).expect('Set-Cookie', /; Secure/);
    await logout().set('Cookie', cookie(next)).expect(204).expect('Set-Cookie', /; Secure/);
  });

  it('does not issue an already expired JWT during the final fractional second of a session', async () => {
    vi.setSystemTime(start + 500);
    const first = await login();
    vi.setSystemTime(start + week + 100);
    await refresh(cookie(first)).expect(401).expect('Set-Cookie', /^refreshToken=;/);
  });

  it('keeps a valid cookie usable after a rate-limited attempt', async () => {
    const initial = cookie(await login());
    for (let i = 0; i < 30; i++) await request(app).post('/api/auth/refresh').expect(401);
    const limited = await refresh(initial).expect(429).expect('Retry-After', '60');
    expect(limited.headers['set-cookie']).toBeUndefined();
    vi.setSystemTime(start + 60_000);
    await refresh(initial).expect(200);
  });

  it('replaces the previous browser session only after valid credentials', async () => {
    const original = await login();
    const attempt = () => request(app).post('/api/auth/login').set('Cookie', cookie(original));
    await attempt().send({ ...credentials, password: 'wrong' }).expect(401);
    await access(original.body.token).expect(200);
    const replacement = await attempt().send(credentials).expect(200);
    await access(original.body.token).expect(401);
    await refresh(cookie(original)).expect(401);
    await access(replacement.body.token).expect(200);
  });

  it('refreshes after JWT expiry and restart, reading the current account without extending the deadline', async () => {
    const first = await login();
    vi.setSystemTime(start + 900_000);
    await access(first.body.token).expect(401);
    db.exec("UPDATE users SET role = 'admin' WHERE id = 1");
    db.close();
    db = openDatabase(file);
    app = createApp(db);
    const next = await refresh(cookie(first)).expect(200).expect('Cache-Control', 'no-store');
    expect(cookie(next)).not.toBe(cookie(first));
    expect(next.body).toEqual({ token: expect.any(String), user: { ...first.body.user, role: 'admin' } });
    await access(next.body.token).expect(200);
    vi.setSystemTime(start + week - 10_000);
    const last = await refresh(cookie(next)).expect(200).expect('Set-Cookie', /Max-Age=10;/);
    expect(decodeJwt(last.body.token).exp).toBe((start + week) / 1000);
    vi.setSystemTime(start + week);
    await access(last.body.token).expect(401);
    await refresh(cookie(last)).expect(401).expect('Set-Cookie', /^refreshToken=;/);
    expect(db.prepare('SELECT COUNT(*) AS n FROM refresh_tokens').get()?.n).toBe(0);
  });

  it('rotates on every use and revokes the entire matching session on reuse, including older generations', async () => {
    const first = await login();
    const separate = await login();
    const next = await refresh(cookie(first)).expect(200);
    const latest = await refresh(cookie(next)).expect(200);
    expect(new Set([first.body.token, next.body.token, latest.body.token]).size).toBe(3);
    await refresh(cookie(first)).expect(401).expect('X-Error-Code', 'UNAUTHORIZED');
    await refresh(cookie(latest)).expect(401);
    for (const reply of [first, next, latest]) await access(reply.body.token).expect(401);
    await access(separate.body.token).expect(200);
    await refresh(cookie(separate)).expect(200);
  });

  it('serializes simultaneous rotation across connections and revokes the winner on replay', async () => {
    const original = cookie(await login());
    const other = openDatabase(file);
    try {
      const replies = await Promise.all([refresh(original),
        request(createApp(other)).post('/api/auth/refresh').set('Cookie', original)]);
      expect(replies.map(r => r.status).sort()).toEqual([200, 401]);
      const winner = replies.find(r => r.status === 200)!;
      await access(winner.body.token).expect(401);
      await refresh(cookie(winner)).expect(401);
    } finally {
      other.close();
    }
  });

  it('rolls back consumption if the replacement cannot be saved', async () => {
    const original = cookie(await login());
    db.exec("CREATE TEMP TRIGGER fail BEFORE INSERT ON refresh_tokens BEGIN SELECT RAISE(ABORT, 'private'); END");
    await refresh(original).expect(500, { error: 'Internal server error.' });
    db.exec('DROP TRIGGER fail');
    await refresh(original).expect(200);
  });

  it('returns one error for missing, malformed, unknown, ambiguous and body-only tokens', async () => {
    const valid = cookie(await login());
    const missing = await request(app).post('/api/auth/refresh').send({ refreshToken: valid.split('=')[1] })
      .expect(401).expect('Cache-Control', 'no-store');
    for (const bad of ['refreshToken=invalid', 'refreshToken=' + 'x'.repeat(43), valid + '; ' + valid]) {
      await refresh(bad).expect(401, missing.body);
    }
    await refresh('other=1; ' + valid).expect(200);
  });

  it('blocks cross-origin browser mutations before touching the session', async () => {
    const original = await login();
    for (const path of ['login', 'refresh', 'logout', 'logout-all']) {
      await request(app).post('/api/auth/' + path).set('Cookie', cookie(original))
        .set('Origin', 'https://unrelated.example').send(credentials).expect(403);
    }
    await refresh(cookie(original)).set('Sec-Fetch-Site', 'cross-site').expect(403);
    await refresh(cookie(original)).set('Host', 'localhost:3000').set('Origin', 'http://localhost:3000').expect(200);
  });

  it('logs out the current session immediately and allows repeat logout without credentials', async () => {
    const first = await login();
    const separate = await login();
    await logout().set('Cookie', cookie(first)).expect(204).expect('Cache-Control', 'no-store')
      .expect('Set-Cookie', /^refreshToken=;.*Path=\/api\/auth;.*Expires=Thu, 01 Jan 1970/);
    await access(first.body.token).expect(401);
    await refresh(cookie(first)).expect(401);
    await logout().set('Cookie', cookie(first)).expect(204);
    await logout().expect(204);
    await access(separate.body.token).expect(200);
    await logout().set('Authorization', 'Bearer ' + separate.body.token).expect(204);
    await refresh(cookie(separate)).expect(401);
  });

  it('can log out with an expired access token using the refresh cookie', async () => {
    const first = await login();
    vi.setSystemTime(start + 900_000);
    await logout().set('Authorization', 'Bearer ' + first.body.token).set('Cookie', cookie(first)).expect(204);
    await refresh(cookie(first)).expect(401);
  });

  it('requires a live access token to log out all sessions and isolates other accounts', async () => {
    const a = await login(), b = await login(), other = await login('other@example.com');
    const all = () => request(app).post('/api/auth/logout-all');
    await all().set('Cookie', cookie(a)).expect(401);
    await all().set('Authorization', 'Bearer ' + a.body.token).send({ userId: 2 }).expect(204);
    for (const session of [a, b]) {
      await access(session.body.token).expect(401);
      await refresh(cookie(session)).expect(401);
    }
    await access(other.body.token).expect(200);
    await refresh(cookie(other)).expect(200);
  });

  it('rejects validly signed legacy tokens and removes sessions when a user is deleted', async () => {
    const legacy = await new SignJWT().setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject('1').setIssuer('event-ticket-booking').setAudience('booking-api')
      .setIssuedAt().setExpirationTime('15m').sign(Buffer.from(secret));
    await access(legacy).expect(401);
    const session = await login();
    db.exec('DELETE FROM users WHERE id = 1');
    await refresh(cookie(session)).expect(401);
    expect(db.prepare('SELECT COUNT(*) AS n FROM refresh_tokens').get()?.n).toBe(0);
  });
});
