import crypto, { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { sessionToken } from './session-token.js';

describe('Bookings', () => {
  const now = '2030-05-20T12:00:00.000Z';
  const referenceFormat = /^BK(?:-[A-HJ-NP-Z2-9]{4}){3}$/;
  let directory: string;
  let filename: string;
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;
  let admin: string;
  let member: string;
  let otherMember: string;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(now));
    const secret = randomBytes(32).toString('hex');
    vi.stubEnv('JWT_SECRET', secret);
    directory = mkdtempSync(join(tmpdir(), 'ticket-booking-'));
    filename = join(directory, 'test.sqlite');
    db = openDatabase(filename);
    db.exec(`
      INSERT INTO users (id, email, password_hash, role) VALUES
        (1, 'admin@example.com', 'unused', 'admin'),
        (2, 'buyer@example.com', 'unused', 'user'),
        (3, 'other@example.com', 'unused', 'user')
    `);
    app = createApp(db);
    const key = Buffer.from(secret);
    admin = 'Bearer ' + await sessionToken(db, 1, key);
    member = 'Bearer ' + await sessionToken(db, 2, key);
    otherMember = 'Bearer ' + await sessionToken(db, 3, key);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    if (db?.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  async function createEvent(changes: Record<string, unknown> = {}): Promise<number> {
    const created = await request(app).post('/api/events').set('Authorization', admin).send({
      eventCode: 'SHOW-1', name: 'Evening Show', venue: 'Pune', category: 'theatre',
      startsAt: '2030-05-20T14:00:00Z', seatsAvailable: 3, ticketPrice: 499.95, ...changes,
    }).expect(201);
    return created.body.event.id;
  }

  function book(id: number | string, tickets: unknown, bearer = member) {
    return request(app).post('/api/events/' + id + '/book').set('Authorization', bearer).send({ tickets });
  }

  function available(id: number) {
    return db.prepare('SELECT seats_available FROM events WHERE id = ?').get(id)?.seats_available;
  }

  function history(bearer = member) {
    return request(app).get('/api/bookings/me').set('Authorization', bearer);
  }

  describe('booking references', () => {
    it('retries a collision and rolls back seats and the checkout key if all attempts collide', async () => {
      const id = await createEvent();
      const buy = () => book(id, 1).set('Idempotency-Key', 'retry-after-collision');
      const random = vi.spyOn(crypto, 'randomInt').mockImplementation(() => 0);
      try {
        const original = await book(id, 1).expect(201);
        expect(original.body.booking.bookingReference).toBe('BK-2222-2222-2222');
        await buy().expect(500);
        expect(available(id)).toBe(2);
        expect((await history()).body.bookings).toHaveLength(1);
        // The first 12 characters repeat the existing reference, then a new candidate succeeds.
        let digits = 0;
        random.mockImplementation(() => digits++ < 12 ? 0 : 1);
        const retried = await buy().expect(201);
        expect(retried.body.booking.bookingReference).toBe('BK-3333-3333-3333');
        await buy().expect(200, retried.body);
        expect(available(id)).toBe(1);
      } finally {
        random.mockRestore();
      }
    });

    it('enforces required, unique and immutable references in SQLite', async () => {
      const id = await createEvent();
      const { body: { booking } } = await book(id, 1).expect(201);
      const duplicate = db.prepare(`
        INSERT INTO bookings (user_id, event_id, tickets, ticket_price_paise, booked_at_ms, booking_reference)
        VALUES (3, ?, 1, 100, 1, ?)
      `);
      expect(() => duplicate.run(id, booking.bookingReference)).toThrow(/unique/i);
      expect(() => duplicate.run(id, null)).toThrow(/required/i);
      expect(() => db.exec('UPDATE bookings SET booking_reference = NULL')).toThrow(/cannot change/i);
    });

    it('assigns distinct references across buyers and purchases, including simultaneous requests', async () => {
      const id = await createEvent();
      const purchases = await Promise.all([book(id, 1), book(id, 1, otherMember), book(id, 1)]);
      const references = purchases.map(({ body }) => body.booking.bookingReference);
      for (const reference of references) expect(reference).toMatch(referenceFormat);
      expect(new Set(references).size).toBe(3);
      expect(available(id)).toBe(0);
    });

    it('keeps one reference on retry, cancellation, restart and a later history lookup', async () => {
      const id = await createEvent();
      const buy = () => book(id, 2).set('Idempotency-Key', 'my-order');
      const { body: { booking } } = await buy().expect(201);
      expect(booking.bookingReference).toMatch(referenceFormat);
      const cancelled = await request(app).post('/api/bookings/' + booking.id + '/cancel')
        .set('Authorization', member).expect(200);
      expect(cancelled.body.booking.bookingReference).toBe(booking.bookingReference);
      db.close();
      db = openDatabase(filename);
      app = createApp(db);
      await buy().expect(200, cancelled.body);
      const replacement = await book(id, 1).expect(201);
      expect(replacement.body.booking.bookingReference).not.toBe(booking.bookingReference);
      const result = await history().query({ bookingReference: booking.bookingReference.toLowerCase(), limit: 1 }).expect(200);
      expect(result.body.pagination.total).toBe(1);
      expect(result.body.bookings).toMatchObject([{ ...cancelled.body.booking, canCancel: false }]);
    });

    it('only returns an exact match belonging to the signed-in buyer', async () => {
      const id = await createEvent();
      const { body: { booking } } = await book(id, 1).expect(201);
      await book(id, 1, otherMember).expect(201);
      const query = { bookingReference: booking.bookingReference };
      await history(otherMember).query(query).expect(200, { bookings: [] });
      await history(admin).query(query).expect(200, { bookings: [] });
      const own = await history().query(query).expect(200);
      expect(own.body.bookings).toMatchObject([booking]);
    });

    it.each(['', 'BK-ABCD', 'BK-0000-1111-OOOO', ['BK-ABCD-EFGH-JKLM', 'BK-WXYZ-2345-6789']]
      .map(bookingReference => ({ bookingReference })))(
      'rejects a malformed or repeated reference (case %#)', async query => {
        const result = await history().query(query).expect(400);
        expect(result.body.error).toContain('bookingReference');
      },
    );
  });

  describe('Idempotency-Key on ticket purchases', () => {
    const key = 'checkout-28a6';

    it('returns one booking for simultaneous retries, including after a restart and sellout', async () => {
      const id = await createEvent({ seatsAvailable: 2 });
      const purchase = () => book(id, 2).set('Idempotency-Key', key);
      const results = await Promise.all([purchase(), purchase()]);
      expect(results.map(result => result.status).sort()).toEqual([200, 201]);
      expect(results[0].body).toEqual(results[1].body);
      expect(available(id)).toBe(0);
      db.close();
      db = openDatabase(filename);
      app = createApp(db);
      await purchase().expect(200, results[0].body);
      expect((await history()).body.bookings).toHaveLength(1);
    });

    it('rejects a change of event or quantity under the same key', async () => {
      const id = await createEvent();
      const second = await createEvent({ eventCode: 'SHOW-2' });
      await book(id, 1).set('Idempotency-Key', key).expect(201);
      const conflict = await book(id, 2).set('Idempotency-Key', key).expect(409);
      expect(conflict.body.error).toMatch(/Idempotency-Key/i);
      await book(second, 1).set('Idempotency-Key', key).expect(409);
      expect(available(id)).toBe(2);
      expect(available(second)).toBe(3);
    });

    it('scopes keys to the buyer and permits separate purchases with different keys', async () => {
      const id = await createEvent();
      const first = await book(id, 1).set('Idempotency-Key', key).expect(201);
      const other = await book(id, 1, otherMember).set('Idempotency-Key', key).expect(201);
      const next = await book(id, 1).set('Idempotency-Key', 'checkout-2').expect(201);
      expect(other.body.booking.userId).toBe(3);
      expect(next.body.booking.id).not.toBe(first.body.booking.id);
      await book(id, 1).set('Idempotency-Key', key)
        .expect(200, { booking: first.body.booking, seatsAvailable: 0 });
    });

    it('returns a cancelled booking without buying seats again or changing the original price', async () => {
      const id = await createEvent();
      const purchase = await book(id, 1).set('Idempotency-Key', key).expect(201);
      await request(app).post('/api/bookings/' + purchase.body.booking.id + '/cancel')
        .set('Authorization', member).expect(200);
      await request(app).put('/api/events/' + id).set('Authorization', admin)
        .send({ ticketPrice: 750 }).expect(200);
      await book(id, 1).set('Idempotency-Key', key).expect(200, {
        booking: { ...purchase.body.booking, status: 'cancelled' }, seatsAvailable: 3,
      });
      expect(available(id)).toBe(3);
    });

    it('only reserves a key when the booking commits', async () => {
      const id = await createEvent({ seatsAvailable: 0 });
      const purchase = () => book(id, 1).set('Idempotency-Key', key);
      await purchase().expect(409);
      await request(app).post('/api/events/' + id + '/add-seats')
        .set('Authorization', admin).send({ seats: 1 }).expect(200);
      const saved = await purchase().expect(201);
      await purchase().expect(200, saved.body);
    });

    it.each(['', 'two keys', 'first,second', 'a'.repeat(129)])(
      'rejects a malformed key before reserving seats (case %#)', async invalid => {
        const id = await createEvent();
        const result = await book(id, 1).set('Idempotency-Key', invalid).expect(400);
        expect(result.body.error).toMatch(/Idempotency-Key/i);
        expect(available(id)).toBe(3);
      },
    );
  });

  describe('GET /api/bookings/me', () => {
    it('counts only owned bookings and keeps cancelled entries and tied timestamps in stable pages', async () => {
      const id = await createEvent();
      const first = (await book(id, 1).expect(201)).body.booking;
      await book(id, 1, otherMember).expect(201);
      const last = (await book(id, 1).expect(201)).body.booking;
      await request(app).post('/api/bookings/' + first.id + '/cancel').set('Authorization', member).expect(200);
      const result = await history().query({ limit: 1, userId: 3 }).expect(200).expect('Cache-Control', 'no-store');
      expect(result.body.pagination).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
      expect(result.body.bookings).toMatchObject([{ ...last, canCancel: true }]);
      const next = await history().query({ page: 2, limit: 1 }).expect(200);
      expect(next.body.bookings).toMatchObject([{ id: first.id, status: 'cancelled', canCancel: false }]);
      await history(admin).query({ limit: 1 }).expect(200, {
        bookings: [], pagination: { page: 1, limit: 1, total: 0, totalPages: 0 },
      });
    });

    it('sorts history by purchase time, current event date, original ticket price and total', async () => {
      const later = await createEvent({ ticketPrice: 100 });
      const earlier = await createEvent({ eventCode: 'EARLY', startsAt: '2030-05-20T13:00:00Z', ticketPrice: 150 });
      const first = (await book(later, 2).expect(201)).body.booking;
      const second = (await book(earlier, 1).expect(201)).body.booking;
      await request(app).put('/api/events/' + later).set('Authorization', admin).send({ ticketPrice: 300 }).expect(200);
      for (const [sortBy, expected] of Object.entries({
        bookedAt: first, startsAt: second, ticketPrice: first, totalPrice: second,
      })) {
        const result = await history().query({ sortBy, order: 'asc', limit: 1 }).expect(200);
        expect(result.body.bookings).toMatchObject([expected]);
      }
      await history().query({ sortBy: 'userId' }).expect(400);
      await history().query({ limit: 0 }).expect(400);
    });

    it('requires authentication and returns an empty list for a new account', async () => {
      await request(app).get('/api/bookings/me').expect(401);
      await history().expect(200, { bookings: [] });
    });

    it('lists only the signed-in buyer’s bookings, newest first, even for tied timestamps', async () => {
      const id = await createEvent();
      const first = await book(id, 1).expect(201);
      const other = await book(id, 1, otherMember).expect(201);
      const last = await book(id, 1).expect(201);
      const result = await history().query({ userId: 3 }).expect(200);
      expect(result.headers['cache-control']).toBe('no-store');
      expect(result.body.bookings).toMatchObject([last.body.booking, first.body.booking]);
      const secondBuyer = await history(otherMember).expect(200);
      expect(secondBuyer.body.bookings).toMatchObject([other.body.booking]);
      await history(admin).expect(200, { bookings: [] });
    });

    it('shows current event details alongside the original purchase price', async () => {
      const id = await createEvent();
      const purchase = await book(id, 2).expect(201);
      await request(app).put('/api/events/' + id).set('Authorization', admin)
        .send({ venue: 'New Hall', ticketPrice: 800 }).expect(200);
      await history().expect(200, { bookings: [{
        ...purchase.body.booking,
        event: {
          eventCode: 'SHOW-1', name: 'Evening Show', venue: 'New Hall',
          category: 'theatre', startsAt: '2030-05-20T14:00:00.000Z',
        },
        canCancel: true, redeemedTickets: [],
      }] });
    });

    it('keeps past events visible and ends cancellation eligibility at the start', async () => {
      const id = await createEvent({ startsAt: '2030-05-20T12:00:00.001Z' });
      const purchase = await book(id, 1).expect(201);
      expect((await history().expect(200)).body.bookings[0].canCancel).toBe(true);
      vi.setSystemTime(new Date('2030-05-20T12:00:00.001Z'));
      const started = await history().expect(200);
      expect(started.body.bookings).toMatchObject([{ ...purchase.body.booking, canCancel: false }]);
      vi.setSystemTime(new Date('2030-05-20T12:10:00Z'));
      expect((await history().expect(200)).body.bookings).toEqual(started.body.bookings);
    });
  });

  describe('POST /api/bookings/:id/cancel', () => {
    function cancel(bookingId: number | string, bearer = member) {
      return request(app).post('/api/bookings/' + bookingId + '/cancel').set('Authorization', bearer);
    }

    it('restores exactly the purchased seats and retains the cancelled record across restarts', async () => {
      const id = await createEvent();
      const { body: { booking } } = await book(id, 2).expect(201);
      await book(id, 1, otherMember).expect(201);
      await request(app).post('/api/events/' + id + '/add-seats').set('Authorization', admin)
        .send({ seats: 5 }).expect(200);
      const cancelled = { ...booking, status: 'cancelled' };
      await cancel(booking.id).expect(200, { booking: cancelled, seatsAvailable: 7 });

      db.close();
      db = openDatabase(filename);
      app = createApp(db);
      expect(available(id)).toBe(7);
      const mine = await history().expect(200);
      expect(mine.body.bookings).toMatchObject([{ ...cancelled, canCancel: false }]);
      const theirs = await history(otherMember).expect(200);
      expect(theirs.body.bookings).toMatchObject([{ status: 'confirmed', canCancel: true }]);
      const retry = await cancel(booking.id).expect(409);
      expect(retry.body.error).toMatch(/already cancelled/i);
      expect(available(id)).toBe(7);
    });

    it('requires authentication and hides other buyers’ bookings even from an admin', async () => {
      const id = await createEvent();
      const { body: { booking } } = await book(id, 2).expect(201);
      await request(app).post('/api/bookings/' + booking.id + '/cancel').expect(401);
      const missing = await cancel(999).expect(404);
      expect(missing.body.error).toMatch(/booking not found/i);
      await cancel(booking.id, otherMember).send({ userId: booking.userId }).expect(404, missing.body);
      await cancel(booking.id, admin).expect(404, missing.body);
      await cancel('1.0').expect(400);
      expect(available(id)).toBe(1);
      expect((await history()).body.bookings[0].status).toBe('confirmed');
    });

    it('allows the owner to cancel one millisecond before the start', async () => {
      const id = await createEvent({ startsAt: '2030-05-20T12:00:00.001Z' });
      const { body: { booking } } = await book(id, 3).expect(201);
      await cancel(booking.id).expect(200);
      expect(available(id)).toBe(3);
      await book(id, 3, otherMember).expect(201);
      expect(available(id)).toBe(0);
    });

    it('keeps confirmed tickets returnable when an admin increases capacity', async () => {
      const id = await createEvent({ seatsAvailable: 1 });
      const { body: { booking } } = await book(id, 1).expect(201);
      const path = '/api/events/' + id + '/add-seats';
      await request(app).post(path).set('Authorization', admin)
        .send({ seats: Number.MAX_SAFE_INTEGER }).expect(400);
      expect(available(id)).toBe(0);
      await cancel(booking.id).expect(200);
      await request(app).post(path).set('Authorization', admin)
        .send({ seats: Number.MAX_SAFE_INTEGER - 1 }).expect(200);
      expect(available(id)).toBe(Number.MAX_SAFE_INTEGER);
    });

    it.each([now, '2030-05-20T11:59:59.999Z'])('honours the rescheduled start at %s', async startsAt => {
      const id = await createEvent();
      const { body: { booking } } = await book(id, 1).expect(201);
      await request(app).put('/api/events/' + id).set('Authorization', admin).send({ startsAt }).expect(200);
      const response = await cancel(booking.id).expect(409);
      expect(response.body.error).toMatch(/started/i);
      expect(available(id)).toBe(2);
      expect((await history()).body.bookings).toMatchObject([{ ...booking, canCancel: false }]);
    });

    it('allows only one concurrent cancellation and protects the cancelled history from deletion', async () => {
      const id = await createEvent();
      const { body: { booking } } = await book(id, 2).expect(201);
      const results = await Promise.all([cancel(booking.id), cancel(booking.id)]);
      expect(results.map(result => result.status).sort()).toEqual([200, 409]);
      expect(available(id)).toBe(3);
      await request(app).delete('/api/events/' + id).set('Authorization', admin).expect(409);
      expect((await history()).body.bookings).toMatchObject([{ status: 'cancelled', canCancel: false }]);
    });

    it('rolls back the cancellation when seat restoration fails, then allows a retry', async () => {
      const id = await createEvent();
      const { body: { booking } } = await book(id, 2).expect(201);
      db.exec(`
        CREATE TEMP TRIGGER reject_restore BEFORE UPDATE OF seats_available ON events
        BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END;
      `);
      const failed = await cancel(booking.id).expect(500);
      expect(failed.body.error).toMatch(/booking/i);
      expect((await history()).body.bookings).toMatchObject([{ ...booking, canCancel: true }]);
      expect(available(id)).toBe(1);
      db.exec('DROP TRIGGER reject_restore');
      await cancel(booking.id).expect(200);
      expect(available(id)).toBe(3);
    });
  });

  it('confirms the authenticated buyer at the stored price and persists the result', async () => {
    const id = await createEvent();
    const response = await request(app).post('/api/events/' + id + '/book')
      .set('Authorization', member)
      .send({ tickets: 2, userId: 3, totalPrice: 1, ticketPrice: 0, status: 'cancelled', bookingReference: 'custom' })
      .expect(201);
    expect(response.body).toEqual({
      booking: {
        id: expect.any(Number), bookingReference: expect.stringMatching(referenceFormat), userId: 2, eventId: id, tickets: 2,
        ticketPrice: 499.95, totalPrice: 999.9, bookedAt: now, status: 'confirmed',
      },
      seatsAvailable: 1,
    });
    const list = await request(app).get('/api/events').set('Authorization', otherMember).expect(200);
    expect(list.body.events[0].seatsAvailable).toBe(1);
    db.close();
    db = openDatabase(filename);
    expect(available(id)).toBe(1);
    expect(db.prepare('SELECT * FROM bookings').all()).toEqual([{
      id: response.body.booking.id, user_id: 2, event_id: id, tickets: 2,
      ticket_price_paise: 49995, total_price_paise: 99990, booked_at_ms: Date.parse(now), status: 'confirmed',
      idempotency_key: null, booking_reference: response.body.booking.bookingReference,
    }]);
  });

  it('preserves the original total after a price edit and charges the next buyer the new price', async () => {
    const id = await createEvent({ ticketPrice: 0.29 });
    const first = await book(id, 2).expect(201);
    expect(first.body.booking.totalPrice).toBe(0.58);
    await request(app).put('/api/events/' + id).set('Authorization', admin)
      .send({ ticketPrice: 100 }).expect(200);
    const second = await book(id, 1, otherMember).expect(201);
    expect(second.body.booking.totalPrice).toBe(100);
    expect(available(id)).toBe(0);
    expect(db.prepare('SELECT total_price_paise FROM bookings ORDER BY id').all())
      .toEqual([{ total_price_paise: 58 }, { total_price_paise: 10000 }]);
  });

  it('accepts the exact remaining capacity of a free event', async () => {
    const id = await createEvent({ ticketPrice: 0 });
    const response = await book(id, 3).expect(201);
    expect(response.body.booking.totalPrice).toBe(0);
    expect(available(id)).toBe(0);
  });

  it('requires a login and distinguishes invalid IDs from missing events', async () => {
    const id = await createEvent();
    await request(app).post('/api/events/' + id + '/book').send({ tickets: 1 }).expect(401);
    await book('1.5', 1).expect(400);
    const missing = await book(999, 1).expect(404);
    expect(missing.body.error).toMatch(/event not found/i);
    expect(available(id)).toBe(3);
    expect(db.prepare('SELECT id FROM bookings').all()).toEqual([]);
  });

  it.each([undefined, null, '2', true, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects an invalid quantity (%j) without changing availability', async tickets => {
      const id = await createEvent();
      const response = await book(id, tickets).expect(400);
      expect(response.body.error).toMatch(/tickets/i);
      expect(available(id)).toBe(3);
      expect(db.prepare('SELECT id FROM bookings').all()).toEqual([]);
    },
  );

  it('leaves the original booking and remaining seat untouched after an excessive request', async () => {
    const id = await createEvent();
    const first = await book(id, 2).expect(201);
    const rejected = await book(id, 2, otherMember).expect(409);
    expect(rejected.body.error).toMatch(/seats/i);
    expect(available(id)).toBe(1);
    expect(db.prepare('SELECT id FROM bookings').all()).toEqual([{ id: first.body.booking.id }]);
  });

  it.each([now, '2030-05-20T11:59:59.999Z'])('rejects a started event (%s)', async startsAt => {
    const id = await createEvent({ startsAt });
    const result = await book(id, 1).expect(409);
    expect(result.body.error).toMatch(/started/i);
    expect(available(id)).toBe(3);
    expect(db.prepare('SELECT id FROM bookings').all()).toEqual([]);
  });

  it('rejects a total that would lose integer precision', async () => {
    const id = await createEvent({ ticketPrice: 50000000000000 });
    const result = await book(id, 2).expect(400);
    expect(result.body.error).toMatch(/total/i);
    expect(available(id)).toBe(3);
    expect(db.prepare('SELECT id FROM bookings').all()).toEqual([]);
  });

  it('confirms just one buyer when two users request the last seat', async () => {
    const id = await createEvent({ seatsAvailable: 1 });
    const responses = await Promise.all([book(id, 1), book(id, 1, otherMember)]);
    expect(responses.map(result => result.status).sort()).toEqual([201, 409]);
    const winner = responses.findIndex(result => result.status === 201);
    expect(responses[winner].body.booking.userId).toBe(winner === 0 ? 2 : 3);
    expect(responses[1 - winner].body.error).toMatch(/seats/i);
    expect(available(id)).toBe(0);
    expect(db.prepare('SELECT user_id, tickets, status FROM bookings').all()).toEqual([
      { user_id: responses[winner].body.booking.userId, tickets: 1, status: 'confirmed' },
    ]);
  });

  it('rolls back the seat change if recording the booking fails and permits a retry', async () => {
    const id = await createEvent();
    db.exec(`
      CREATE TEMP TRIGGER reject_insert BEFORE INSERT ON bookings
      BEGIN SELECT RAISE(ABORT, 'simulated failure'); END;
    `);
    const failed = await book(id, 2).expect(500).expect('X-Error-Code', 'BOOKING_FAILED');
    expect(failed.body.error).toMatch(/booking/i);
    expect(available(id)).toBe(3);
    expect(db.prepare('SELECT id FROM bookings').all()).toEqual([]);
    db.exec('DROP TRIGGER reject_insert');
    await book(id, 2).expect(201);
    expect(available(id)).toBe(1);
  });
});
