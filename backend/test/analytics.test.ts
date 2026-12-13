import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { ticketCode } from '../src/tickets.js';
import { sessionToken } from './session-token.js';

describe('GET /api/admin/analytics', () => {
  const path = '/api/admin/analytics';
  const now = '2030-05-20T12:00:00.000Z';
  const start = '2030-05-20T13:00:00.000Z';
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;
  let admin: string;
  let buyer: string;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(now));
    const secret = randomBytes(32).toString('hex');
    vi.stubEnv('JWT_SECRET', secret);
    db = openDatabase(':memory:');
    db.exec(`
      INSERT INTO users VALUES (1, 'admin@example.com', 'unused', 'admin'),
        (2, 'buyer@example.com', 'unused', 'user')
    `);
    app = createApp(db);
    admin = 'Bearer ' + await sessionToken(db, 1, Buffer.from(secret));
    buyer = 'Bearer ' + await sessionToken(db, 2, Buffer.from(secret));
  });

  afterEach(() => {
    db.close();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  function dashboard() {
    return request(app).get(path).set('Authorization', admin);
  }

  async function event(code: string, changes: Record<string, unknown> = {}): Promise<number> {
    const created = await request(app).post('/api/events').set('Authorization', admin).send({
      eventCode: code, name: 'Show ' + code, category: 'music', venue: 'Pune',
      startsAt: start, seatsAvailable: 8, ticketPrice: 499.95, ...changes,
    }).expect(201);
    return created.body.event.id;
  }

  function buy(id: number, tickets: number) {
    return request(app).post('/api/events/' + id + '/book').set('Authorization', buyer).send({ tickets });
  }

  it('requires a valid token and the current admin role before processing filters', async () => {
    await request(app).get(path).expect(401);
    await request(app).get(path).set('Authorization', 'Bearer invalid').expect(401);
    await request(app).get(path).set('Authorization', buyer).query({ page: 0 }).expect(403);
    await dashboard().expect(200);
    db.exec("UPDATE users SET role = 'user' WHERE id = 1");
    await dashboard().expect(403);
  });

  it('returns numeric zeros and empty lists without any events', async () => {
    const result = await dashboard().expect(200).expect('Cache-Control', 'no-store');
    expect(result.body).toEqual({
      generatedAt: now, currency: 'INR',
      summary: {
        totalEvents: 0, upcomingEvents: 0, confirmedBookings: 0, cancelledBookings: 0,
        ticketsSold: 0, ticketsCancelled: 0, revenue: 0, seatsAvailable: 0, capacity: 0,
        occupancyRate: 0, cancellationRate: 0, checkedIn: 0, attendanceRate: 0,
      },
      popularEvents: [], events: [],
    });
  });

  it('uses purchase prices and weighted totals across confirmed, cancelled, free and zero-capacity events', async () => {
    const id = await event('A');
    const free = await event('B', { ticketPrice: 0, seatsAvailable: 2 });
    await event('C', { seatsAvailable: 0 });
    const first = await buy(id, 3).set('Idempotency-Key', 'sale').expect(201);
    await buy(id, 3).set('Idempotency-Key', 'sale').expect(200);
    const cancelled = await buy(id, 2).expect(201);
    await request(app).post('/api/bookings/' + cancelled.body.booking.id + '/cancel')
      .set('Authorization', buyer).expect(200);
    await request(app).put('/api/events/' + id).set('Authorization', admin).send({ ticketPrice: 100.10 }).expect(200);
    await request(app).post('/api/events/' + id + '/add-seats').set('Authorization', admin).send({ seats: 2 }).expect(200);
    await buy(id, 1).expect(201);
    await buy(free, 2).expect(201);
    for (let number = 1; number <= 3; number++) {
      const { code } = ticketCode(db, 2, first.body.booking.id, number);
      const action = number === 3 ? 'verify' : 'redeem';
      await request(app).post('/api/events/' + id + '/tickets/' + action)
        .set('Authorization', admin).send({ code }).expect(200);
    }
    const result = await dashboard().expect(200);
    expect(result.body.summary).toEqual({
      totalEvents: 3, upcomingEvents: 3, confirmedBookings: 3, cancelledBookings: 1,
      ticketsSold: 6, ticketsCancelled: 2, revenue: 1599.95, seatsAvailable: 6, capacity: 12,
      occupancyRate: 50, cancellationRate: 25, checkedIn: 2, attendanceRate: 33.33,
    });
    expect(result.body.events[0]).toEqual({
      eventId: id, eventCode: 'A', name: 'Show A', venue: 'Pune', category: 'music', startsAt: start,
      confirmedBookings: 2, cancelledBookings: 1, ticketsSold: 4, ticketsCancelled: 2,
      revenue: 1599.95, capacity: 10, seatsAvailable: 6, occupancyRate: 40,
      checkedIn: 2, attendanceRate: 50, cancellationRate: 33.33,
    });
    expect(result.body.events[1]).toMatchObject({ revenue: 0, ticketsSold: 2, capacity: 2, occupancyRate: 100 });
    expect(result.body.events[2]).toMatchObject({ capacity: 0, occupancyRate: 0, attendanceRate: 0, cancellationRate: 0 });
    expect(result.body.popularEvents).toEqual([
      { eventId: id, eventCode: 'A', name: 'Show A', ticketsSold: 4 },
      { eventId: free, eventCode: 'B', name: 'Show B', ticketsSold: 2 },
    ]);
    expect(result.text).not.toMatch(/@example\.com|bookingReference|userId|redeemedBy|ET1:|BK-/);
  });

  it('counts cancelled bookings even when there are no remaining sales', async () => {
    const id = await event('RETURN');
    const purchase = await buy(id, 3).expect(201);
    expect((await dashboard().expect(200)).body.summary.revenue).toBe(1499.85);
    await request(app).post('/api/bookings/' + purchase.body.booking.id + '/cancel')
      .set('Authorization', buyer).expect(200);
    const { body } = await dashboard().expect(200);
    expect(body.summary).toMatchObject({
      ticketsSold: 0, revenue: 0, capacity: 8, seatsAvailable: 8, occupancyRate: 0,
      cancelledBookings: 1, ticketsCancelled: 3, cancellationRate: 100, attendanceRate: 0,
    });
    expect(body.popularEvents).toEqual([]);
  });

  it('filters by event start including past events and applies filters to every part of the response', async () => {
    await event('STARTED', { startsAt: now });
    const id = await event('MIDNIGHT', { startsAt: '2030-05-21T05:30:00+05:30' });
    await buy(id, 2).expect(201);
    await event('OTHER', { startsAt: '2030-05-21T12:00:00Z', category: 'theatre' });
    await event('LATER', { startsAt: '2030-05-22T00:00:00Z' });
    expect((await dashboard().expect(200)).body.summary).toMatchObject({ totalEvents: 4, upcomingEvents: 3 });
    const result = await dashboard().query({
      fromDate: '2030-05-21', toDate: '2030-05-21', category: 'MUSIC', name: 'mid', venue: 'pune',
      minPrice: '499.95', maxPrice: '499.95',
    }).expect(200);
    expect(result.body.summary).toMatchObject({ totalEvents: 1, ticketsSold: 2, revenue: 999.9 });
    expect(result.body.events).toMatchObject([{ eventId: id, startsAt: '2030-05-21T00:00:00.000Z' }]);
    expect(result.body.popularEvents).toMatchObject([{ eventId: id }]);
    const empty = await dashboard().query({ toDate: '2030-05-19', page: 1 }).expect(200);
    expect(empty.body.summary.totalEvents).toBe(0);
    expect(empty.body.popularEvents).toEqual([]);
    expect(empty.body.pagination.totalPages).toBe(0);
  });

  it('ranks the five best sellers by ticket count and ID independently of the sorted event page', async () => {
    const quantities = [1, 3, 4, 2, 5, 3, 3];
    for (const [index, tickets] of quantities.entries()) {
      const id = await event('E' + index, { ticketPrice: index === 0 ? 100 : 0.1 });
      await buy(id, tickets).expect(201);
    }
    const query = { sortBy: 'revenue', order: 'desc', page: 1, limit: 2 };
    const { body } = await dashboard().query(query).expect(200);
    expect(body.events).toMatchObject([{ eventId: 1, revenue: 100 }, { eventId: 5, revenue: 0.5 }]);
    expect(body.pagination).toEqual({ page: 1, limit: 2, total: 7, totalPages: 4 });
    expect(body.summary).toMatchObject({ totalEvents: 7, ticketsSold: 21, revenue: 102 });
    expect(body.popularEvents.map((entry: { eventId: number }) => entry.eventId)).toEqual([5, 3, 2, 6, 7]);
    const last = await dashboard().query({ ...query, page: 5 }).expect(200);
    expect(last.body.events).toEqual([]);
    expect(last.body.summary).toEqual(body.summary);
    expect(last.body.popularEvents).toEqual(body.popularEvents);
  });

  it('rejects a combined sale value outside safe paise precision even when each purchase fits', async () => {
    const id = await event('BIG', { ticketPrice: 50_000_000_000_000 });
    await buy(id, 1).expect(201);
    expect((await dashboard().expect(200)).body.summary.revenue).toBe(50_000_000_000_000);
    await buy(id, 1).expect(201);
    const result = await dashboard().expect(422).expect('Content-Type', /json/);
    expect(result.body.error).toMatch(/too large/i);
  });

  it('checks overall capacity even if a page omits one of the events', async () => {
    await event('BIG', { seatsAvailable: Number.MAX_SAFE_INTEGER });
    await event('SMALL', { seatsAvailable: 2 });
    const result = await dashboard().query({ limit: 1 }).expect(422);
    expect(result.body.error).toMatch(/too large/i);
    const filtered = await dashboard().query({ name: 'small' }).expect(200);
    expect(filtered.body.summary.capacity).toBe(2);
  });

  it.each([
    { fromDate: '2030-02-30' }, { fromDate: '2030-05-22', toDate: '2030-05-21' },
    { category: ['music', 'theatre'] }, { page: 0 }, { limit: 101 }, { sortBy: 'userId' }, { order: 'invalid' },
  ])('rejects invalid dashboard options %j', async query => {
    const result = await dashboard().query(query).expect(400);
    expect(result.body.error).toEqual(expect.any(String));
  });
});
