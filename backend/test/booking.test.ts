import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { issueToken } from '../src/tokens.js';

describe('POST /api/events/:id/book', () => {
  const now = '2030-05-20T12:00:00.000Z';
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
    admin = 'Bearer ' + await issueToken('1', key);
    member = 'Bearer ' + await issueToken('2', key);
    otherMember = 'Bearer ' + await issueToken('3', key);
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

  it('confirms the authenticated buyer at the stored price and persists the result', async () => {
    const id = await createEvent();
    const response = await request(app).post('/api/events/' + id + '/book')
      .set('Authorization', member)
      .send({ tickets: 2, userId: 3, totalPrice: 1, ticketPrice: 0, status: 'cancelled' })
      .expect(201);
    expect(response.body).toEqual({
      booking: {
        id: expect.any(Number), userId: 2, eventId: id, tickets: 2,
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
});
