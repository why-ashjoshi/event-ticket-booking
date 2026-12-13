import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';

const secret = randomBytes(32).toString('hex');
const key = Buffer.from(secret);
const credentials = { email: 'member@example.com', password: 'ExamplePassword123!' };

function signedToken(subject = '1') {
  return new SignJWT({ sid: 'fixture-session' })
    .setJti('fixture-access')
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer('event-ticket-booking')
    .setAudience('booking-api')
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime('15m');
}

const invalidHeaders: [string, () => Promise<string>][] = [
  ['wrong authorization scheme', async () => 'Basic ' + await signedToken().sign(key)],
  ['malformed token', async () => 'Bearer invalid'],
  ['altered signature', async () => {
    const token = await signedToken().sign(key);
    const [header, payload, signature] = token.split('.');
    const first = signature[0] === 'a' ? 'b' : 'a';
    return 'Bearer ' + [header, payload, first + signature.slice(1)].join('.');
  }],
  ['expired token', async () => 'Bearer ' + await signedToken().setExpirationTime(1).sign(key)],
  ['wrong audience', async () => 'Bearer ' + await signedToken().setAudience('other-api').sign(key)],
  ['wrong issuer', async () => 'Bearer ' + await signedToken().setIssuer('other-issuer').sign(key)],
  ['wrong signing key', async () => 'Bearer ' + await signedToken().sign(randomBytes(32))],
  ['invalid subject', async () => 'Bearer ' + await signedToken('1.0').sign(key)],
];

describe('Bearer authentication', () => {
  let directory: string;
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    vi.stubEnv('JWT_SECRET', secret);
    directory = mkdtempSync(join(tmpdir(), 'ticket-auth-'));
    db = openDatabase(join(directory, 'test.sqlite'));
    app = createApp(db);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    if (db?.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('accepts a login token, reads the current role and rejects a removed account', async () => {
    const registered = await request(app).post('/api/auth/register').send(credentials).expect(201);
    const login = await request(app).post('/api/auth/login').send(credentials).expect(200);
    const bearer = 'Bearer ' + login.body.token;
    await request(app).get('/api/bookings/me').set('Authorization', bearer).expect(200);
    const createEvent = () => request(app).post('/api/events').set('Authorization', bearer).send({
      eventCode: 'DEMO', name: 'Meetup', venue: 'Pune', category: 'talk',
      startsAt: '2099-01-01T12:00:00Z', ticketPrice: 50, seatsAvailable: 10,
    });
    await createEvent().expect(403);

    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(registered.body.user.id);
    await createEvent().expect(201);

    db.prepare('DELETE FROM users WHERE id = ?').run(registered.body.user.id);
    await request(app).get('/api/events').set('Authorization', bearer).expect(401);
  });

  it.each(['/api/events', '/api/bookings/me'])('requires a token for %s', async path => {
    const response = await request(app).get(path).expect(401);
    expect(response.headers['www-authenticate']).toBe('Bearer');
    expect(response.body).toEqual({ error: expect.any(String) });
  });

  it('forbids ordinary users from managing events or adding seats', async () => {
    await request(app).post('/api/auth/register').send(credentials).expect(201);
    const login = await request(app).post('/api/auth/login').send(credentials).expect(200);
    const bearer = 'Bearer ' + login.body.token;
    await request(app).post('/api/events').set('Authorization', bearer).expect(403);
    await request(app).put('/api/events/1').set('Authorization', bearer).expect(403);
    await request(app).delete('/api/events/1').set('Authorization', bearer).expect(403);
    await request(app).post('/api/events/1/add-seats').set('Authorization', bearer).expect(403);
  });

  it.each(invalidHeaders)('rejects requests with %s', async (_reason, makeHeader) => {
    db.prepare('INSERT INTO users (id, email, password_hash) VALUES (1, ?, ?)').run(credentials.email, 'unused');
    db.prepare("INSERT INTO auth_sessions VALUES ('fixture-session', 1, ?)").run(Date.now() + 60_000);
    await request(app).get('/api/events').set('Authorization', 'Bearer ' + await signedToken().sign(key)).expect(200);
    const authorization = await makeHeader();
    await request(app).get('/api/events').set('Authorization', authorization).expect(401);
  });

  it('requires a strong configured key in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', undefined);
    expect(() => createApp(db)).toThrow(/JWT_SECRET/);
    vi.stubEnv('JWT_SECRET', 'short');
    expect(() => createApp(db)).toThrow(/JWT_SECRET/);
  });
});
