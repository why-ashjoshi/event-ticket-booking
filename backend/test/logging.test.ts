import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { sessionToken } from './session-token.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('structured request logging', () => {
  const secret = randomBytes(32).toString('hex');
  let db: ReturnType<typeof openDatabase>;
  let lines: string[];

  beforeEach(() => {
    lines = [];
    vi.spyOn(console, 'log').mockImplementation(line => { lines.push(line); });
    vi.stubEnv('LOG_LEVEL', 'info');
    vi.stubEnv('JWT_SECRET', secret);
    db = openDatabase(':memory:');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (db.isOpen) db.close();
  });

  function records() {
    return lines.map(line => JSON.parse(line));
  }

  it('correlates concurrent responses with exactly one timed record each and ignores client IDs', async () => {
    const app = createApp(db);
    const supplied = randomUUID();
    const replies = await Promise.all(Array.from({ length: 8 }, () =>
      request(app).get('/api/health').set('X-Request-Id', supplied).expect(200)));
    const ids = replies.map(reply => reply.headers['x-request-id']);
    expect(new Set(ids).size).toBe(8);
    expect(ids).not.toContain(supplied);
    const entries = records();
    expect(entries).toHaveLength(8);
    for (const id of ids) {
      expect(id).toMatch(uuid);
      const entry = entries.find(row => row.requestId === id);
      expect(entry).toEqual({
        timestamp: expect.any(String), level: 'info', event: 'http.request', requestId: id,
        method: 'GET', route: '/api/health', status: 200, durationMs: expect.any(Number),
      });
      expect(new Date(entry.timestamp).toISOString()).toBe(entry.timestamp);
      expect(entry.durationMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('logs matched templates and drops private headers, bodies, queries, path values and unknown URLs', async () => {
    db.exec("INSERT INTO users (id, email, password_hash, role) VALUES (1, 'private@example.com', 'unused', 'admin')");
    const token = await sessionToken(db, 1, Buffer.from(secret));
    const app = createApp(db);
    const reply = await request(app).post('/api/events/798641/tickets/verify?token=private-query')
      .set('Authorization', 'Bearer ' + token).set('Cookie', 'session=private-cookie')
      .set('Idempotency-Key', 'private-key').send({ code: 'private-ticket' }).expect(400);
    await request(app).get('/api/private-path?email=private@example.com').expect(404);
    await request(app).post('/api/auth/login').type('json').send('{"password":"private-password",').expect(400);
    await request(app).get('/api/events').set('Authorization', 'Bearer private-token').expect(401);
    expect(records()).toMatchObject([
      { requestId: reply.headers['x-request-id'], route: '/api/events/:id/tickets/verify', level: 'warn',
        status: 400, errorCode: 'BAD_REQUEST' },
      { route: null, status: 404, errorCode: 'ROUTE_NOT_FOUND' },
      { route: null, status: 400, errorCode: 'INVALID_JSON' },
      { route: null, status: 401, errorCode: 'UNAUTHORIZED' },
    ]);
    const output = lines.join('');
    for (const value of ['private', '/798641/', token, secret, 'Authorization', 'password', 'Cookie']) {
      expect(output).not.toContain(value);
    }
  });

  it('correlates asynchronous server failures without disclosing SQL, credentials or stack traces', async () => {
    db.exec("CREATE TEMP TRIGGER fail BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT, 'private SQL detail'); END;");
    const reply = await request(createApp(db)).post('/api/auth/register')
      .send({ email: 'private@example.com', password: 'private-secret' }).expect(500);
    expect(records()).toEqual([{
      timestamp: expect.any(String), event: 'http.request', requestId: reply.headers['x-request-id'],
      method: 'POST', route: '/api/auth/register', status: 500, durationMs: expect.any(Number),
      errorCode: 'INTERNAL_ERROR', level: 'error',
    }]);
    expect(lines[0]).not.toMatch(/private|SQL|stack|Error:/i);
  });

  it.each([
    ['warn', [401, 500]], ['error', [500]], ['silent', []],
  ] as const)('filters at %s while keeping request IDs on every response', async (level, expected) => {
    vi.stubEnv('LOG_LEVEL', level);
    const app = createApp(db);
    await request(app).get('/api/health').expect(200).expect('X-Request-Id', uuid);
    await request(app).get('/api/events').expect(401).expect('X-Request-Id', uuid);
    db.close();
    await request(app).get('/api/health').expect(500).expect('X-Request-Id', uuid);
    expect(records().map(entry => entry.status)).toEqual(expected);
  });

  it('rejects invalid logging configuration at startup', () => {
    vi.stubEnv('LOG_LEVEL', 'invalid');
    expect(() => createApp(db)).toThrow(/LOG_LEVEL/);
  });

  it('records an interrupted upload once without reporting a successful response', async () => {
    const server = createApp(db).listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing test port.');
      const incoming = once(server, 'request');
      const client = httpRequest({
        hostname: '127.0.0.1', port: address.port, path: '/api/auth/login', method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': '500' },
      });
      client.on('error', () => {}); // Destroying the connection intentionally resets the socket.
      client.write('{"password":"private');
      const [, response] = await incoming;
      const closed = once(response, 'close');
      client.destroy();
      await closed;
      expect(records()).toMatchObject([{
        event: 'http.aborted', level: 'warn', requestId: expect.stringMatching(uuid), status: null,
      }]);
      expect(lines[0]).not.toContain('private');
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
