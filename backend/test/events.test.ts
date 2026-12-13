import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { sessionToken } from './session-token.js';

const concert = {
  eventCode: 'PUN-101',
  name: 'Acoustic Evening',
  venue: 'Pune Amphitheatre',
  category: 'concert',
  startsAt: '2030-05-20T18:30:00+05:30',
  ticketPrice: 499.95,
  seatsAvailable: 50,
};

describe('Events', () => {
  let directory: string;
  let filename: string;
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;
  let admin: string;
  let member: string;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-05-20T12:00:00Z'));
    const secret = randomBytes(32).toString('hex');
    vi.stubEnv('JWT_SECRET', secret);
    directory = mkdtempSync(join(tmpdir(), 'ticket-events-'));
    filename = join(directory, 'test.sqlite');
    db = openDatabase(filename);
    db.exec(`
      INSERT INTO users (id, email, password_hash, role) VALUES
        (1, 'admin@example.com', 'unused', 'admin'),
        (2, 'user@example.com', 'unused', 'user')
    `);
    app = createApp(db);
    admin = 'Bearer ' + await sessionToken(db, 1, Buffer.from(secret));
    member = 'Bearer ' + await sessionToken(db, 2, Buffer.from(secret));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    if (db?.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  function createEvent(changes: Record<string, unknown> = {}) {
    return request(app).post('/api/events').set('Authorization', admin)
      .send({ ...concert, ...changes });
  }

  function listEvents() {
    return request(app).get('/api/events').set('Authorization', member);
  }

  function search(query: Record<string, string | string[]> = {}) {
    return request(app).get('/api/events/search').set('Authorization', member).query(query);
  }

  describe('event pagination and sorting', () => {
    it('keeps the complete list by default and returns the last partial page on request', async () => {
      const events = [];
      for (let i = 0; i < 11; i++) {
        const result = await createEvent({ eventCode: 'TIE-' + i }).expect(201);
        events.push(result.body.event);
      }
      await listEvents().expect(200, { events });
      await listEvents().query({ page: 2 }).expect(200, {
        events: events.slice(10), pagination: { page: 2, limit: 10, total: 11, totalPages: 2 },
      });
      await listEvents().query({ limit: 100 }).expect(200, {
        events, pagination: { page: 1, limit: 100, total: 11, totalPages: 1 },
      });
    });

    it('sorts the whole list by date or numeric price before taking a page, breaking ties by ID', async () => {
      const first = (await createEvent({ eventCode: 'FIRST', ticketPrice: 9.99 }).expect(201)).body.event;
      const second = (await createEvent({ eventCode: 'SECOND', ticketPrice: 9.99 }).expect(201)).body.event;
      const late = (await createEvent({
        eventCode: 'LATE', ticketPrice: 100, startsAt: '2030-05-21T00:00:00Z',
      }).expect(201)).body.event;
      const free = (await createEvent({ eventCode: 'FREE', ticketPrice: 0, seatsAvailable: 0 }).expect(201)).body.event;
      await listEvents().query({ sortBy: 'ticketPrice' }).expect(200, { events: [free, first, second, late] });
      await listEvents().query({ sortBy: 'startsAt', order: 'desc' })
        .expect(200, { events: [late, free, second, first] });
      const query = { sortBy: 'ticketPrice', order: 'desc', limit: 2 };
      await listEvents().query(query).expect(200, {
        events: [late, second], pagination: { page: 1, limit: 2, total: 4, totalPages: 2 },
      });
      await listEvents().query({ ...query, page: 2 }).expect(200, {
        events: [first, free], pagination: { page: 2, limit: 2, total: 4, totalPages: 2 },
      });
    });

    it('counts only upcoming matches and distinguishes an empty page from an empty search', async () => {
      const expensive = (await createEvent().expect(201)).body.event;
      await createEvent({ eventCode: 'CHEAP', ticketPrice: 9 }).expect(201);
      await createEvent({ eventCode: 'OTHER', venue: 'Mumbai' }).expect(201);
      await createEvent({ eventCode: 'PAST', startsAt: '2030-05-20T12:00:00Z' }).expect(201);
      const query = { venue: 'pune', minPrice: '9', sortBy: 'ticketPrice', order: 'asc', limit: '1' };
      await search({ ...query, page: '2' }).expect(200, {
        events: [expensive], pagination: { page: 2, limit: 1, total: 2, totalPages: 2 },
      });
      await search({ ...query, page: '3' }).expect(200, {
        events: [], pagination: { page: 3, limit: 1, total: 2, totalPages: 2 },
      });
      await search({ ...query, minPrice: '500' }).expect(200, {
        events: [], pagination: { page: 1, limit: 1, total: 0, totalPages: 0 },
      });
    });

    it.each([
      ['page', '0'], ['page', '-1'], ['page', '1.5'], ['page', '9007199254740991'],
      ['limit', ''], ['limit', '101'], ['limit', '1e1'], ['limit', ['1', '2']],
      ['sortBy', 'bookedAt'], ['sortBy', 'constructor'], ['sortBy', ['ticketPrice', 'startsAt']],
      ['order', 'sideways'], ['order', ['asc', 'desc']],
    ] as [string, string | string[]][])('rejects invalid %s (%s) on both routes', async (field, value) => {
      const query = { [field]: value };
      const list = await listEvents().query(query).expect(400);
      expect(list.body.error).toContain(field);
      await search(query).expect(400, list.body);
    });
  });

  describe('PUT /api/events/:id', () => {
    function update(id: number | string, changes: Record<string, unknown>) {
      return request(app).put('/api/events/' + id).set('Authorization', admin).send(changes);
    }

    it('updates details while keeping the ID, the current code and omitted fields', async () => {
      const { body: { event } } = await createEvent().expect(201);
      const updated = await update(event.id, {
        eventCode: ' pun-101 ', venue: ' New Hall ', ticketPrice: 0,
      }).expect(200);
      expect(updated.body.event).toEqual({ ...event, venue: 'New Hall', ticketPrice: 0 });
      await search({ venue: 'New Hall', maxPrice: '0' }).expect(200, { events: [updated.body.event] });
    });

    it('accepts a complete edit and applies creation rules to the new values', async () => {
      const created = await createEvent().expect(201);
      const changes = {
        ...concert, eventCode: ' talk-20 ', category: 'conference', name: 'Tech Talk',
        startsAt: '2030-05-23T12:30:00+05:30', ticketPrice: 0.29,
      };
      const updated = await update(created.body.event.id, changes).expect(200);
      expect(updated.body.event).toEqual({
        ...changes, id: created.body.event.id, eventCode: 'TALK-20', startsAt: '2030-05-23T07:00:00.000Z',
      });
      await listEvents().expect(200, { events: [updated.body.event] });
    });

    it('rejects another event’s normalized code and preserves both records', async () => {
      const first = await createEvent().expect(201);
      const second = await createEvent({ eventCode: 'OTHER' }).expect(201);
      const result = await update(second.body.event.id, { name: 'Changed', eventCode: ' pun-101 ' }).expect(409);
      expect(result.body.error).toMatch(/event code.*already/i);
      await listEvents().expect(200, { events: [first.body.event, second.body.event] });
    });

    it.each([
      {}, { id: 8 }, { name: '  ' }, { category: null }, { ticketPrice: -1 },
      { startsAt: '2030-02-30T10:00:00Z' }, { seatsAvailable: -2 },
    ])('rejects invalid edits %j without changing the event', async changes => {
      const original = await createEvent().expect(201);
      const result = await update(original.body.event.id, changes).expect(400);
      expect(result.body.error).toEqual(expect.any(String));
      await listEvents().expect(200, { events: [original.body.event] });
    });

    it('distinguishes invalid IDs from missing events', async () => {
      await update('1e0', { name: 'Edited' }).expect(400);
      const missing = await update(999, { name: 'Edited' }).expect(404);
      expect(missing.body.error).toMatch(/event not found/i);
    });
  });

  describe('POST /api/events/:id/add-seats', () => {
    function addSeats(id: string | number, seats: unknown) {
      return request(app).post('/api/events/' + id + '/add-seats').set('Authorization', admin).send({ seats });
    }

    it('reopens a sold-out event and adds both concurrent increments', async () => {
      const { body: { event } } = await createEvent({ seatsAvailable: 0 }).expect(201);
      const first = await addSeats(event.id, 50).expect(200);
      expect(first.body.event).toEqual({ ...event, seatsAvailable: 50 });
      await Promise.all([addSeats(event.id, 2).expect(200), addSeats(event.id, 5).expect(200)]);
      await listEvents().expect(200, { events: [{ ...event, seatsAvailable: 57 }] });
    });

    it('waits for a short write from a second database connection', async () => {
      const { body: { event } } = await createEvent().expect(201);
      // The second writer must be able to commit while the main thread waits in SQLite.
      const writer = new Worker(`
        const { DatabaseSync } = require('node:sqlite');
        const { parentPort, workerData } = require('node:worker_threads');
        const db = new DatabaseSync(workerData);
        db.exec('BEGIN IMMEDIATE; UPDATE events SET seats_available = seats_available + 2');
        parentPort.postMessage('locked');
        setTimeout(() => {
          db.exec('COMMIT');
          db.close();
        }, 250);
      `, { eval: true, workerData: filename });
      try {
        await once(writer, 'message');
        const result = await addSeats(event.id, 5).expect(200);
        expect(result.body.event.seatsAvailable).toBe(57);
      } finally {
        await writer.terminate();
      }
    });

    it('prevents a stale edit from overwriting added seats or changing other fields', async () => {
      const { body: { event } } = await createEvent().expect(201);
      await addSeats(event.id, 10).expect(200);
      await request(app).put('/api/events/' + event.id).set('Authorization', admin)
        .send({ ...concert, name: 'Stale edit' }).expect(409);
      await listEvents().expect(200, { events: [{ ...event, seatsAvailable: 60 }] });
    });

    it.each([undefined, null, true, '5', 0, -1, 0.5, Number.MAX_SAFE_INTEGER])(
      'rejects invalid or overflowing additions (%j) without changing availability', async seats => {
        const { body: { event } } = await createEvent().expect(201);
        const response = await addSeats(event.id, seats).expect(400);
        expect(response.body.error).toMatch(/seats/i);
        await listEvents().expect(200, { events: [event] });
      },
    );

    it('distinguishes invalid IDs from missing events', async () => {
      await addSeats('1.5', 1).expect(400);
      const missing = await addSeats(999, 1).expect(404);
      expect(missing.body.error).toMatch(/event not found/i);
    });
  });

  describe('DELETE /api/events/:id', () => {
    function remove(id: number | string) {
      return request(app).delete('/api/events/' + id).set('Authorization', admin);
    }

    it('removes only the requested event from storage, listings and search', async () => {
      const first = await createEvent().expect(201);
      const other = await createEvent({ eventCode: 'OTHER' }).expect(201);
      await remove(first.body.event.id).expect(204);
      await listEvents().expect(200, { events: [other.body.event] });
      await search({ name: 'Acoustic' }).expect(200, { events: [other.body.event] });
      expect(db.prepare('SELECT id FROM events').all()).toEqual([{ id: other.body.event.id }]);
    });

    it('keeps a retried delete from targeting a newly created replacement', async () => {
      const original = await createEvent().expect(201);
      await remove(original.body.event.id).expect(204);
      const replacement = await createEvent().expect(201);
      expect(replacement.body.event.id).not.toBe(original.body.event.id);
      await remove(original.body.event.id).expect(404);
      await listEvents().expect(200, { events: [replacement.body.event] });
    });

    it('keeps an event when a booking record references it', async () => {
      const { body: { event } } = await createEvent().expect(201);
      const booked = await request(app).post('/api/events/' + event.id + '/book')
        .set('Authorization', member).send({ tickets: 1 }).expect(201);
      const response = await remove(event.id).expect(409);
      expect(response.body.error).toMatch(/booking/i);
      await listEvents().expect(200, { events: [{ ...event, seatsAvailable: 49 }] });
      expect(db.prepare('SELECT id, event_id FROM bookings').all())
        .toEqual([{ id: booked.body.booking.id, event_id: event.id }]);
    });

    it('reports invalid and missing IDs', async () => {
      await remove('0').expect(400);
      const missing = await remove(999).expect(404);
      expect(missing.body.error).toMatch(/event not found/i);
    });
  });

  it('requires a signed-in admin for all three mutations and leaves denied requests harmless', async () => {
    const { body: { event } } = await createEvent().expect(201);
    const path = '/api/events/' + event.id;
    for (const action of [
      () => request(app).put(path).send({ name: 'Edit' }),
      () => request(app).post(path + '/add-seats').send({ seats: 5 }),
      () => request(app).delete(path),
    ]) {
      await action().expect(401);
      await action().set('Authorization', member).expect(403);
    }
    await listEvents().expect(200, { events: [event] });
  });

  describe('GET /api/events/search', () => {
    it('requires authentication even when filters are supplied', async () => {
      await request(app).get('/api/events/search?venue=Pune').expect(401);
    });

    it('matches the upcoming list and its ordering when no filters are supplied', async () => {
      await createEvent({ eventCode: 'LATER', startsAt: '2030-05-21T00:00:00Z' }).expect(201);
      await createEvent({ seatsAvailable: 0 }).expect(201);
      await createEvent({ eventCode: 'STARTED', startsAt: '2030-05-20T12:00:00Z' }).expect(201);
      const list = await listEvents().expect(200);
      await search().expect(200, list.body);
      await search({ name: 'Acoustic' }).expect(200, list.body);
    });

    it('matches partial names and venues and whole categories without regard to case', async () => {
      const first = await createEvent().expect(201);
      const second = await createEvent({
        eventCode: 'OTHER', name: 'Café Sessions', venue: 'Mumbai Hall', category: 'conference',
      }).expect(201);
      await search({ name: ' ouSTic ' }).expect(200, { events: [first.body.event] });
      await search({ name: 'CAFÉ' }).expect(200, { events: [second.body.event] });
      await search({ venue: 'bai H' }).expect(200, { events: [second.body.event] });
      await search({ category: 'CONCERT' }).expect(200, { events: [first.body.event] });
      await search({ category: 'con' }).expect(200, { events: [] });
      await search({ name: 'Acoustic', venue: 'Mumbai' }).expect(200, { events: [] });
    });

    it('treats punctuation in search terms literally', async () => {
      await createEvent().expect(201);
      const special = await createEvent({ eventCode: 'PCT', name: "100%_Live at O'Brien's" }).expect(201);
      await search({ name: "%_Live at O'Brien" }).expect(200, { events: [special.body.event] });
      await search({ name: '%' }).expect(200, { events: [special.body.event] });
    });

    it('includes both ends of a UTC calendar day and supports one-sided date ranges', async () => {
      const before = await createEvent().expect(201);
      const first = await createEvent({ eventCode: 'FIRST', startsAt: '2030-05-21T00:00:00Z' }).expect(201);
      const last = await createEvent({ eventCode: 'LAST', startsAt: '2030-05-21T23:59:59.999Z' }).expect(201);
      const after = await createEvent({ eventCode: 'AFTER', startsAt: '2030-05-22T00:00:00Z' }).expect(201);

      await search({ fromDate: '2030-05-21', toDate: '2030-05-21' })
        .expect(200, { events: [first.body.event, last.body.event] });
      await search({ toDate: '2030-05-20' }).expect(200, { events: [before.body.event] });
      await search({ fromDate: '2030-05-22' }).expect(200, { events: [after.body.event] });
    });

    it('compares timestamps by instant, including offsets and exact endpoints', async () => {
      const target = await createEvent().expect(201);
      await createEvent({ eventCode: 'LATER', startsAt: '2030-05-20T13:00:00.001Z' }).expect(201);
      await search({ fromDate: '2030-05-20T18:30:00+05:30', toDate: '2030-05-20T13:00:00Z' })
        .expect(200, { events: [target.body.event] });
    });

    it('includes exact price boundaries, zero and single-sided filters', async () => {
      const free = await createEvent({ eventCode: 'FREE', ticketPrice: 0 }).expect(201);
      const cheap = await createEvent({ eventCode: 'CHEAP', ticketPrice: 0.29 }).expect(201);
      const paid = await createEvent().expect(201);
      await search({ maxPrice: '0' }).expect(200, { events: [free.body.event] });
      await search({ minPrice: '499.95' }).expect(200, { events: [paid.body.event] });
      await search({ minPrice: '0.29', maxPrice: '0.29' }).expect(200, { events: [cheap.body.event] });
      await search({ minPrice: '0.30', maxPrice: '499.94' }).expect(200, { events: [] });
    });

    it('applies all five filters together and excludes events that have started', async () => {
      const target = await createEvent().expect(201);
      await createEvent({ eventCode: 'EXPENSIVE', ticketPrice: 500.01 }).expect(201);
      await createEvent({ eventCode: 'OTHER', venue: 'Mumbai' }).expect(201);
      await createEvent({ eventCode: 'LATE', startsAt: '2030-05-21T13:00:00Z' }).expect(201);
      await createEvent({ eventCode: 'PAST', startsAt: '2030-05-20T11:00:00Z' }).expect(201);
      await search({
        name: 'evening', venue: 'PUNE', category: 'concert',
        fromDate: '2030-05-20', toDate: '2030-05-20', minPrice: '400', maxPrice: '500',
      }).expect(200, { events: [target.body.event] });
    });

    it.each([
      ['fromDate', '2030-02-29'],
      ['toDate', '2030-05-20T15:00'],
      ['minPrice', '-1'],
      ['maxPrice', '5.001'],
      ['minPrice', '1e2'],
      ['maxPrice', 'free'],
      ['minPrice', ''],
      ['venue', '   '],
      ['category', ['concert', 'sports']],
      ['fromDate', ['2030-05-20', '2030-05-21']],
    ] as [string, string | string[]][])('rejects invalid %s (%s)', async (field, value) => {
      const response = await search({ [field]: value }).expect(400);
      expect(response.body.error).toContain(field);
    });

    it('rejects reversed date and price ranges with specific errors', async () => {
      const dates = await search({ fromDate: '2030-05-22', toDate: '2030-05-21' }).expect(400);
      expect(dates.body.error).toMatch(/fromDate.*toDate/);
      const prices = await search({ minPrice: '100.01', maxPrice: '100' }).expect(400);
      expect(prices.body.error).toMatch(/minPrice.*maxPrice/);
    });
  });

  it('stores every event field, generates the ID and survives a restart', async () => {
    const created = await createEvent().expect(201);
    expect(created.body).toEqual({
      event: { ...concert, id: expect.any(Number), startsAt: '2030-05-20T13:00:00.000Z' },
    });
    db.close();
    db = openDatabase(filename);
    app = createApp(db);
    await listEvents().expect(200, { events: [created.body.event] });
  });

  it('requires authentication to list and admin access to create', async () => {
    await request(app).get('/api/events').expect(401);
    await request(app).post('/api/events').send(concert).expect(401);
    await request(app).post('/api/events').set('Authorization', member).send(concert).expect(403);
    await listEvents().expect(200, { events: [] });
  });

  it('rejects duplicate codes without replacing the original event', async () => {
    const original = await createEvent().expect(201);
    const duplicate = await createEvent({ eventCode: ' pun-101 ', name: 'Different event' }).expect(409);
    expect(duplicate.body.error).toMatch(/event code.*already/i);
    await listEvents().expect(200, { events: [original.body.event] });
  });

  it.each([
    ['eventCode', '  '],
    ['name', undefined],
    ['venue', 12],
    ['category', ''],
    ['startsAt', '2030-02-30T15:00:00Z'],
    ['startsAt', '2030-05-20T15:00:00'],
    ['startsAt', 'not a date'],
    ['ticketPrice', -1],
    ['ticketPrice', 1.001],
    ['ticketPrice', '50'],
    ['seatsAvailable', -1],
    ['seatsAvailable', 1.5],
    ['seatsAvailable', '10'],
  ] as const)('rejects invalid %s (%s) without saving the event', async (field, value) => {
    const result = await createEvent({ [field]: value }).expect(400);
    expect(result.body.error).toContain(field);
    await listEvents().expect(200, { events: [] });
  });

  it('lists upcoming events by start time, including free and sold-out events', async () => {
    const later = await createEvent().expect(201);
    const next = await createEvent({
      eventCode: 'FREE', startsAt: '2030-05-20T12:00:00.001Z', ticketPrice: 0, seatsAvailable: 0,
    }).expect(201);
    expect(next.body.event.id).not.toBe(later.body.event.id);
    await createEvent({ eventCode: 'NOW', startsAt: '2030-05-20T12:00:00Z' }).expect(201);
    await createEvent({ eventCode: 'PAST', startsAt: '2030-05-20T11:59:59Z' }).expect(201);
    await listEvents().expect(200, { events: [next.body.event, later.body.event] });
    vi.setSystemTime(new Date('2030-05-20T12:00:00.001Z'));
    await listEvents().expect(200, { events: [later.body.event] });
  });
});
