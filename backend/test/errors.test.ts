import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { sessionToken } from './session-token.js';

describe('API error responses', () => {
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;
  let bearer: string;

  beforeEach(async () => {
    const secret = randomBytes(32).toString('hex');
    vi.stubEnv('JWT_SECRET', secret);
    db = openDatabase(':memory:');
    db.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'member@example.com', 'unused')");
    bearer = 'Bearer ' + await sessionToken(db, 1, Buffer.from(secret));
    app = createApp(db);
  });

  afterEach(() => {
    if (db.isOpen) db.close();
    vi.unstubAllEnvs();
  });

  function failure(call: request.Test, status: number, code: string, error: string) {
    return call.expect(status).expect('Content-Type', /application\/json/)
      .expect('Cache-Control', 'no-store').expect('X-Error-Code', code)
      .expect({ error });
  }

  it('does not echo a malformed body or its credentials', async () => {
    const call = request(app).post('/api/auth/login').type('json').send('{"password":"private",');
    await failure(call, 400, 'INVALID_JSON', 'Malformed JSON body.');
  });

  it('rejects oversized JSON and unsupported character sets', async () => {
    const login = () => request(app).post('/api/auth/login');
    await failure(login().send({ value: 'x'.repeat(102400) }), 413, 'PAYLOAD_TOO_LARGE', 'Request body too large.');
    await failure(login().set('Content-Type', 'application/json; charset=iso-8859-1').send('{}'),
      415, 'UNSUPPORTED_ENCODING', 'Unsupported request encoding.');
  });

  it.each(['gzip', 'br', 'deflate'])('treats corrupt %s data as bad input', async encoding => {
    const call = request(app).post('/api/auth/login').type('json').set('Content-Encoding', encoding).send('bad-data');
    await failure(call, 400, 'BAD_REQUEST', 'Invalid request body.');
  });

  it('distinguishes unsupported compression from corrupt data', async () => {
    const call = request(app).post('/api/auth/login').type('json').set('Content-Encoding', 'unknown').send('{}');
    await failure(call, 415, 'UNSUPPORTED_ENCODING', 'Unsupported request encoding.');
  });

  it('keeps invalid route parameters and missing routes distinct', async () => {
    await failure(request(app).post('/api/events/%ZZ/book').set('Authorization', bearer),
      400, 'INVALID_PATH', 'Invalid URL encoding.');
    await failure(request(app).get('/api/unknown?private=value'), 404, 'ROUTE_NOT_FOUND', 'Route not found.');
    await failure(request(app).post('/api/events/999/book').set('Authorization', bearer).send({ tickets: 1 }),
      404, 'NOT_FOUND', 'Event not found.');
  });

  it('preserves validation messages, bearer challenges and role checks', async () => {
    await failure(request(app).post('/api/auth/login').send({}),
      400, 'BAD_REQUEST', 'Enter a valid email address.');
    await failure(request(app).get('/api/admin/analytics'), 401, 'UNAUTHORIZED', 'A valid access token is required.')
      .expect('WWW-Authenticate', 'Bearer');
    await failure(request(app).get('/api/admin/analytics').set('Authorization', bearer),
      403, 'FORBIDDEN', 'Administrator access is required.');
  });

  it('hides synchronous database errors even on the health endpoint', async () => {
    db.close();
    await failure(request(app).get('/api/health'), 500, 'INTERNAL_ERROR', 'Internal server error.');
  });

  it('hides an asynchronous registration failure and leaves later requests unaffected', async () => {
    db.exec("CREATE TEMP TRIGGER fail BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT, 'private SQL detail'); END;");
    const call = request(app).post('/api/auth/register').send({ email: 'new@example.com', password: 'secret' });
    await failure(call, 500, 'INTERNAL_ERROR', 'Internal server error.');
    expect(db.prepare('SELECT count(*) AS total FROM users').get()?.total).toBe(1);
    const ok = await request(app).get('/api/health').expect(200, { status: 'ok' });
    expect(ok.headers['x-error-code']).toBeUndefined();
  });
});
