import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { sessionToken } from './session-token.js';

describe('Event waitlist', () => {
  const now = Date.parse('2030-05-20T12:00:00Z');
  const start = now + 30 * 60_000;
  const key = randomBytes(32).toString('hex');
  let directory: string;
  let filename: string;
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;
  let admin: string, buyer: string, first: string, second: string, third: string;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    vi.stubEnv('JWT_SECRET', key);
    directory = mkdtempSync(join(tmpdir(), 'ticket-waitlist-'));
    filename = join(directory, 'test.sqlite');
    db = openDatabase(filename);
    app = createApp(db);
    const users = db.prepare('INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)');
    [admin, buyer, first, second, third] = await Promise.all([1, 2, 3, 4, 5].map(async id => {
      users.run(id, id + '@example.com', 'unused', id === 1 ? 'admin' : 'user');
      return 'Bearer ' + await sessionToken(db, id, Buffer.from(key));
    }));
    const insert = db.prepare(`
      INSERT INTO events (id, event_code, name, venue, category, starts_at_ms, price_paise, seats_available)
      VALUES (?, ?, 'Recital', 'Pune', 'music', ?, 12550, ?)
    `);
    insert.run(1, 'SHOW', start, 3);
    insert.run(2, 'EXTRA', start, 0);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    if (db.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const enroll = (token: string, tickets: unknown = 1, event = 1) =>
    request(app).post('/api/events/' + event + '/waitlist').set('Authorization', token).send({ tickets, userId: 2 });
  const mine = (token: string) => request(app).get('/api/waitlist/me').set('Authorization', token);
  const leave = (token: string, id: number) => request(app).delete('/api/waitlist/' + id).set('Authorization', token);
  const book = (token: string, tickets: number) =>
    request(app).post('/api/events/1/book').set('Authorization', token).send({ tickets });
  const cancel = (id: number) => request(app).post('/api/bookings/' + id + '/cancel').set('Authorization', buyer);
  const add = (seats: number, event = 1) =>
    request(app).post('/api/events/' + event + '/add-seats').set('Authorization', admin).send({ seats });
  const history = async (token: string) =>
    (await request(app).get('/api/bookings/me').set('Authorization', token).expect(200)).body.bookings;
  const available = () => db.prepare('SELECT seats_available AS seats FROM events WHERE id = 1').get()?.seats;

  it('keeps positions private and stable across restarts, including ties and separate events', async () => {
    await book(buyer, 3).expect(201);
    const result = await enroll(first, 2).expect(201).expect('Cache-Control', 'no-store');
    expect(result.body.entry).toEqual({
      id: expect.any(Number), eventId: 1, eventCode: 'SHOW', name: 'Recital', startsAt: new Date(start).toISOString(),
      tickets: 2, ticketPrice: 125.5, position: 1, joinedAt: new Date(now).toISOString(),
    });
    const next = await enroll(second).expect(201);
    expect(next.body.entry.position).toBe(2);
    const other = await enroll(first, 1, 2).expect(201);
    expect(other.body.entry.position).toBe(1);
    db.close();
    db = openDatabase(filename);
    app = createApp(db);
    await mine(first).expect(200, { entries: [result.body.entry, other.body.entry] }).expect('Cache-Control', 'no-store');
    await mine(second).expect(200, { entries: [next.body.entry] });
    await mine(buyer).query({ userId: 3 }).expect(200, { entries: [] });
    expect(await history(first)).toEqual([]);
    expect(available()).toBe(0);
  });

  it('requires authentication and validates events, ticket counts and eligibility', async () => {
    await request(app).post('/api/events/1/waitlist').expect(401);
    await request(app).get('/api/waitlist/me').expect(401);
    await request(app).delete('/api/waitlist/1').expect(401);
    await enroll(first, 1, 0).expect(400);
    await enroll(first, 1, 999).expect(404);
    await leave(first, 0).expect(400);
    await enroll(first).expect(409);
    await book(buyer, 3).expect(201);
    await enroll(buyer).expect(409);
    for (const value of [0, -1, '1', 1.25, null, Number.MAX_SAFE_INTEGER + 1]) {
      await enroll(first, value).expect(400);
    }
    await enroll(first, 4).expect(409);
    db.exec('UPDATE events SET price_paise = 9007199254740991 WHERE id = 1');
    await enroll(first, 2).expect(400);
    await mine(first).expect(200, { entries: [] });
  });

  it('upgrades a version 8 database while preserving purchases, retry keys and QR tickets', async () => {
    const purchase = await book(buyer, 3).set('Idempotency-Key', 'upgrade').expect(201);
    const path = '/api/bookings/' + purchase.body.booking.id + '/tickets/1/qr';
    const qr = await request(app).get(path).set('Authorization', buyer).expect(200);
    // Recreate the previous schema in this test's disposable file.
    db.exec('DROP TABLE refresh_tokens; DROP TABLE auth_sessions; DROP TABLE email_outbox; DROP TABLE waitlist; PRAGMA user_version = 8');
    db.close();
    db = openDatabase(filename);
    app = createApp(db);
    buyer = 'Bearer ' + await sessionToken(db, 2, Buffer.from(key));
    first = 'Bearer ' + await sessionToken(db, 3, Buffer.from(key));
    await book(buyer, 3).set('Idempotency-Key', 'upgrade').expect(200, purchase.body);
    expect(db.prepare('SELECT COUNT(*) AS count FROM email_outbox').get()?.count).toBe(0);
    const restored = await request(app).get(path).set('Authorization', buyer).expect(200);
    expect(restored.body.equals(qr.body)).toBe(true);
    await enroll(first).expect(201);
    await cancel(purchase.body.booking.id).expect(200);
    expect(await history(first)).toHaveLength(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('removes pending requests when an event without booking history is deleted', async () => {
    const queued = await enroll(first, 1, 2).expect(201);
    await request(app).delete('/api/events/2').set('Authorization', admin).expect(204);
    await mine(first).expect(200, { entries: [] });
    await leave(first, queued.body.entry.id).expect(404);
    expect(db.prepare('SELECT COUNT(*) AS total FROM waitlist').get()?.total).toBe(0);
  });

  it('accepts only one simultaneous join and protects a new entry from stale deletion retries', async () => {
    await book(buyer, 3).expect(201);
    const results = await Promise.all([enroll(first), enroll(first)]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    const id = results.find(r => r.status === 201)!.body.entry.id;
    await enroll(first, 2).expect(409);
    await leave(second, id).expect(404);
    await leave(admin, id).expect(404);
    await leave(first, id).expect(204);
    const again = await enroll(first).expect(201);
    expect(again.body.entry.id).not.toBe(id);
    await leave(first, id).expect(404);
    await mine(first).expect(200, { entries: [again.body.entry] });
  });

  it('converts a cancellation into regular bookings in order at the agreed prices', async () => {
    const purchase = await book(buyer, 3).set('Idempotency-Key', 'original').expect(201);
    await enroll(first, 2).expect(201);
    await request(app).put('/api/events/1').set('Authorization', admin).send({ ticketPrice: 180 }).expect(200);
    await enroll(second).expect(201);
    await enroll(third).expect(201);
    const cancelled = await cancel(purchase.body.booking.id).expect(200);
    expect(cancelled.body.seatsAvailable).toBe(0);
    await cancel(purchase.body.booking.id).expect(409);
    await book(buyer, 3).set('Idempotency-Key', 'original').expect(200, cancelled.body);
    const [a] = await history(first);
    const [b] = await history(second);
    expect(a).toMatchObject({ tickets: 2, ticketPrice: 125.5, totalPrice: 251, status: 'confirmed',
      bookingReference: expect.stringMatching(/^BK-/), canCancel: true });
    expect(b).toMatchObject({ tickets: 1, ticketPrice: 180, status: 'confirmed' });
    expect(a.id).toBeLessThan(b.id);
    expect(a.bookingReference).not.toBe(b.bookingReference);
    await request(app).get('/api/bookings/' + a.id + '/tickets/2/qr').set('Authorization', first).expect(200);
    await mine(first).expect(200, { entries: [] });
    expect((await mine(third)).body.entries[0].position).toBe(1);
    expect(await history(third)).toEqual([]);
    const report = await request(app).get('/api/admin/analytics').set('Authorization', admin).expect(200);
    expect(report.body.summary).toMatchObject({ revenue: 431, ticketsSold: 3, capacity: 3, seatsAvailable: 0 });
  });

  it('holds partial availability for the oldest group and advances the queue when it leaves', async () => {
    const one = await book(buyer, 1).expect(201);
    await book(buyer, 2).expect(201);
    const group = await enroll(first, 2).expect(201);
    await enroll(second).expect(201);
    expect((await cancel(one.body.booking.id).expect(200)).body.seatsAvailable).toBe(1);
    expect(await history(second)).toEqual([]);
    await book(third, 1).expect(409);
    for (const path of ['/api/events', '/api/events/search']) {
      const list = await request(app).get(path).set('Authorization', third).expect(200);
      expect(list.body.events[0]).toMatchObject({ id: 1, seatsAvailable: 1, waitlistOnly: true });
    }
    expect((await enroll(third).expect(201)).body.entry.position).toBe(3);
    await leave(first, group.body.entry.id).expect(204);
    expect(await history(first)).toEqual([]);
    expect(await history(second)).toHaveLength(1);
    expect(available()).toBe(0);
    expect((await mine(third)).body.entries[0].position).toBe(1);
  });

  it('allocates added seats before direct purchases and returns only the remainder', async () => {
    await book(buyer, 3).expect(201);
    await enroll(first, 2).expect(201);
    await enroll(second).expect(201);
    await enroll(third, 1, 2).expect(201);
    expect((await add(1).expect(200)).body.event.seatsAvailable).toBe(1);
    expect(await history(first)).toEqual([]);
    expect((await add(4).expect(200)).body.event.seatsAvailable).toBe(2);
    expect(await history(first)).toHaveLength(1);
    expect(await history(second)).toHaveLength(1);
    await book(third, 2).expect(201);
    expect(available()).toBe(0);
    expect((await mine(third)).body.entries[0].eventId).toBe(2);
    expect((await add(1, 2).expect(200)).body.event.seatsAvailable).toBe(0);
  });

  it('expires at the event start and never revives the queue after rescheduling', async () => {
    await enroll(first, 1, 2).expect(201);
    vi.setSystemTime(start);
    admin = 'Bearer ' + await sessionToken(db, 1, Buffer.from(key));
    first = 'Bearer ' + await sessionToken(db, 3, Buffer.from(key));
    second = 'Bearer ' + await sessionToken(db, 4, Buffer.from(key));
    await mine(first).expect(200, { entries: [] });
    await enroll(second, 1, 2).expect(409);
    await add(1, 2).expect(200);
    await request(app).put('/api/events/2').set('Authorization', admin)
      .send({ startsAt: new Date(start + 100000).toISOString() }).expect(200);
    await add(1, 2).expect(200);
    await mine(first).expect(200, { entries: [] });
    expect(await history(first)).toEqual([]);
  });

  it('rolls back queue changes, seat releases and earlier promotions if a later insert fails', async () => {
    const purchase = await book(buyer, 3).expect(201);
    await enroll(first).expect(201);
    await enroll(second).expect(201);
    db.exec(`CREATE TEMP TRIGGER fail BEFORE INSERT ON bookings WHEN NEW.user_id = 4
      BEGIN SELECT RAISE(ABORT, 'private promotion error'); END;`);
    await cancel(purchase.body.booking.id).expect(500, { error: 'Could not save the booking.' });
    await add(2).expect(500);
    expect(available()).toBe(0);
    expect((await history(buyer))[0].status).toBe('confirmed');
    expect(await history(first)).toEqual([]);
    expect((await mine(first)).body.entries[0].position).toBe(1);
    expect((await mine(second)).body.entries[0].position).toBe(2);
    db.exec('DROP TRIGGER fail');
    expect((await cancel(purchase.body.booking.id).expect(200)).body.seatsAvailable).toBe(1);
  });

  it('serializes competing releases and regular checkout without duplicate fulfillment', async () => {
    const purchase = await book(buyer, 3).expect(201);
    await enroll(first, 3).expect(201);
    await enroll(second, 1).expect(201);
    const otherDb = openDatabase(filename);
    try {
      const otherApp = createApp(otherDb);
      const extra = request(otherApp).post('/api/events/1/add-seats').set('Authorization', admin).send({ seats: 1 });
      await Promise.all([cancel(purchase.body.booking.id).expect(200), extra.expect(200), book(third, 1).expect(409)]);
      expect(available()).toBe(0);
      expect(await history(first)).toHaveLength(1);
      expect(await history(second)).toHaveLength(1);
      expect(await history(third)).toHaveLength(0);
    } finally {
      otherDb.close();
    }
  });
});
