import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { sessionToken } from './session-token.js';

describe('Booking email outbox', () => {
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;
  let buyer: string, waiting: string;

  beforeEach(async () => {
    const secret = randomBytes(32).toString('hex');
    vi.stubEnv('JWT_SECRET', secret);
    vi.stubEnv('EMAIL_MODE', undefined);
    db = openDatabase(':memory:');
    db.exec(`
      INSERT INTO users (id, email, password_hash) VALUES
        (1, 'buyer@example.com', 'private-hash'), (2, 'waiting@example.com', 'private-hash');
      INSERT INTO events VALUES (1, 'MAY', 'Evening concert', 'Pune', 'music', 4102444800000, 12550, 2);
    `);
    app = createApp(db);
    buyer = 'Bearer ' + await sessionToken(db, 1, Buffer.from(secret));
    waiting = 'Bearer ' + await sessionToken(db, 2, Buffer.from(secret));
  });

  afterEach(() => {
    db.close();
    vi.unstubAllEnvs();
  });

  const book = () => request(app).post('/api/events/1/book').set('Authorization', buyer)
    .set('Idempotency-Key', 'private-key').send({ tickets: 2, email: 'wrong@example.com' });
  const cancel = (token: string) => request(app).post('/api/bookings/1/cancel').set('Authorization', token);
  const join = () => request(app).post('/api/events/1/waitlist').set('Authorization', waiting).send({ tickets: 1 });
  const queued = () => db.prepare('SELECT booking_id, kind, mode, status, payload FROM email_outbox ORDER BY id')
    .all().map(({ payload, ...row }) => ({ ...row, data: JSON.parse(String(payload)) }));

  it('queues one confirmation for a committed purchase and preserves the original event details', async () => {
    const purchase = await book().expect(201);
    await book().expect(200, purchase.body);
    await request(app).post('/api/events/1/book').set('Authorization', waiting).send({ tickets: 1 }).expect(409);
    db.exec("UPDATE events SET name = 'Renamed', venue = 'Mumbai', price_paise = 1");
    expect(queued()).toMatchObject([{
      booking_id: 1, kind: 'confirmation', status: 'pending', mode: 'preview',
      data: { recipient: 'buyer@example.com', reference: purchase.body.booking.bookingReference,
        eventName: 'Evening concert', venue: 'Pune', startsAt: '2100-01-01T00:00:00.000Z',
        tickets: 2, totalPaise: 25100 },
    }]);
    expect(JSON.stringify(queued())).not.toMatch(/private|wrong|Bearer/);
  });

  it('sends separate cancellation and promotion notices only to the affected buyers', async () => {
    await book().expect(201);
    await join().expect(201);
    await cancel(waiting).expect(404);
    expect(queued()).toHaveLength(1);
    await cancel(buyer).expect(200);
    await cancel(buyer).expect(409);
    await book().expect(200);
    const history = await request(app).get('/api/bookings/me').set('Authorization', waiting).expect(200);
    expect(queued()).toMatchObject([
      { booking_id: 1, kind: 'confirmation', data: { recipient: 'buyer@example.com' } },
      { booking_id: 1, kind: 'cancellation', data: { recipient: 'buyer@example.com', totalPaise: 25100 } },
      { booking_id: 2, kind: 'promotion', data: { recipient: 'waiting@example.com', totalPaise: 12550,
        reference: history.body.bookings[0].bookingReference } },
    ]);
  });

  it('never leaves cancellation or promotion notices behind after rollback', async () => {
    await book().expect(201);
    await join().expect(201);
    db.exec(`CREATE TEMP TRIGGER abort_queue BEFORE DELETE ON waitlist
      BEGIN SELECT RAISE(ABORT, 'rollback'); END;`);
    await cancel(buyer).expect(500);
    expect(queued()).toMatchObject([{ kind: 'confirmation' }]);
    expect(db.prepare('SELECT status FROM bookings').all()).toEqual([{ status: 'confirmed' }]);
    db.exec('DROP TRIGGER abort_queue');
    await cancel(buyer).expect(200);
    expect(queued()).toHaveLength(3);
  });
});
