import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { sessionToken } from './session-token.js';

describe('QR tickets', () => {
  const start = Date.parse('2030-05-20T14:00:00Z');
  const hour = 3_600_000;
  const key = randomBytes(32).toString('hex');
  let directory: string;
  let filename: string;
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;
  let admin: string;
  let buyer: string;
  let other: string;
  let booking: { id: number; bookingReference: string };

  async function token(id: number) {
    return 'Bearer ' + await sessionToken(db, id, Buffer.from(key));
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start - 2 * hour);
    vi.stubEnv('JWT_SECRET', key);
    directory = mkdtempSync(join(tmpdir(), 'qr-tickets-'));
    filename = join(directory, 'tickets.sqlite');
    db = openDatabase(filename);
    db.exec(`
      INSERT INTO users VALUES (1,'admin@example.com','unused','admin'),
        (2,'buyer@example.com','unused','user'), (3,'other@example.com','unused','user');
      INSERT INTO events VALUES (1,'SHOW','Concert','Pune','music',${start},49995,5),
        (2,'OTHER','Other show','Pune','music',${start},10000,5);
    `);
    app = createApp(db);
    [admin, buyer, other] = await Promise.all([token(1), token(2), token(3)]);
    const result = await request(app).post('/api/events/1/book').set('Authorization', buyer)
      .set('Idempotency-Key', 'checkout').send({ tickets: 2 }).expect(201);
    booking = result.body.booking;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    if (db?.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const qrPath = (number: number, id = booking.id) => '/api/bookings/' + id + '/tickets/' + number + '/qr';
  const download = (number: number) => request(app).get(qrPath(number)).set('Authorization', buyer);
  const cancel = () => request(app).post('/api/bookings/' + booking.id + '/cancel').set('Authorization', buyer);
  const history = () => request(app).get('/api/bookings/me').set('Authorization', buyer);

  async function scan(number = 1) {
    const result = await download(number).expect(200).expect('Content-Type', /image\/png/).expect('Cache-Control', /no-store/);
    const { data, width, height } = PNG.sync.read(result.body);
    const decoded = jsQR.default(new Uint8ClampedArray(data), width, height);
    if (!decoded) throw new Error('Ticket image did not scan.');
    return decoded.data;
  }

  function check(action: 'verify' | 'redeem', code: unknown, event = 1, server = app) {
    return request(server).post('/api/events/' + event + '/tickets/' + action)
      .set('Authorization', admin).send({ code });
  }

  it('issues a distinct scannable PNG per ticket and preserves it after a restart', async () => {
    const code = await scan();
    expect(code).toContain(booking.bookingReference);
    expect(code).not.toContain('buyer@example.com');
    expect(await scan(2)).not.toBe(code);
    db.close();
    db = openDatabase(filename);
    app = createApp(db);
    expect(await scan()).toBe(code);
    const verified = await check('verify', code).expect(200);
    expect(verified.body.ticket).toEqual({
      bookingReference: booking.bookingReference, ticketNumber: 1, tickets: 2, eventId: 1,
      canRedeem: true, redeemedAt: null,
    });
    await check('verify', code).expect(200, verified.body);
    expect((await history()).body.bookings[0]).toMatchObject({ canCancel: true, redeemedTickets: [] });
  });

  it('only allows the owner to download a purchased ticket number', async () => {
    await request(app).get(qrPath(1)).expect(401);
    for (const bearer of [admin, other]) {
      await request(app).get(qrPath(1)).set('Authorization', bearer).expect(404);
    }
    await download(0).expect(400);
    await download(1.5).expect(400);
    await download(3).expect(404);
    await request(app).get(qrPath(1, -1)).set('Authorization', buyer).expect(400);
    await request(app).get(qrPath(1, 9999)).set('Authorization', buyer).expect(404);
  });

  it.each(['verify', 'redeem'] as const)('requires an admin and a valid code for the selected event to %s', async action => {
    const path = '/api/events/1/tickets/' + action;
    await request(app).post(path).expect(401);
    await request(app).post(path).set('Authorization', buyer).expect(403);
    await check(action, null).expect(400);
    await check(action, booking.bookingReference).expect(400);
    const code = await scan();
    await check(action, code, 0).expect(400);
    await check(action, code, 2).expect(404);
    const changed = code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A');
    await check(action, changed).expect(404);
    await check('verify', code).expect(200);
  });

  it('rejects a saved QR code and blocks new downloads after cancellation', async () => {
    const code = await scan();
    await cancel().expect(200);
    await download(1).expect(409);
    await download(2).expect(409);
    await check('verify', code).expect(409);
    await check('redeem', code).expect(409);
  });

  it('redeems each ticket once, blocks cancellation after first entry and leaves capacity unchanged', async () => {
    const code = await scan(2);
    const redeemed = await check('redeem', code).expect(200);
    expect(redeemed.body.ticket).toMatchObject({
      ticketNumber: 2, canRedeem: false, redeemedAt: new Date().toISOString(),
    });
    await check('verify', code).expect(409);
    await check('redeem', code).expect(409);
    await download(2).expect(409);
    await cancel().expect(409);
    expect((await history()).body.bookings[0]).toMatchObject({ canCancel: false, redeemedTickets: [2] });
    await check('redeem', await scan(1)).expect(200);
    expect((await history()).body.bookings[0].redeemedTickets).toEqual([1, 2]);
    expect(db.prepare('SELECT seats_available FROM events WHERE id = 1').get()?.seats_available).toBe(3);
  });

  it('uses the current schedule and covers the opening and closing boundaries', async () => {
    const code = await scan();
    db.prepare('UPDATE events SET starts_at_ms = ? WHERE id = 1').run(start + 1);
    const early = await check('verify', code).expect(200);
    expect(early.body.ticket.canRedeem).toBe(false);
    await check('redeem', code).expect(409);
    vi.setSystemTime(start - 2 * hour + 1);
    await check('redeem', code).expect(200);
    const remaining = await scan(2);
    vi.setSystemTime(start + 6 * hour);
    admin = await token(1);
    buyer = await token(2);
    expect((await check('verify', remaining).expect(200)).body.ticket.canRedeem).toBe(true);
    vi.setSystemTime(start + 6 * hour + 1);
    await check('verify', remaining).expect(409);
    await check('redeem', remaining).expect(409);
    await download(2).expect(409);
  });

  it('leaves the ticket usable if recording admission fails and returns a generic ticket error', async () => {
    const code = await scan();
    db.exec(`
      CREATE TEMP TRIGGER fail_admission BEFORE UPDATE OF redeemed_at_ms ON tickets
      BEGIN SELECT RAISE(ABORT, 'simulated database error'); END;
    `);
    await check('redeem', code).expect(500, { error: 'Could not process the ticket.' })
      .expect('X-Error-Code', 'TICKET_FAILED');
    db.exec('DROP TRIGGER fail_admission');
    const result = await check('verify', code).expect(200);
    expect(result.body.ticket.canRedeem).toBe(true);
    await check('redeem', code).expect(200);
  });

  it('admits exactly once across two connections, even after reopening the database', async () => {
    const code = await scan();
    const second = openDatabase(filename);
    try {
      const results = await Promise.all([check('redeem', code), check('redeem', code, 1, createApp(second))]);
      expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    } finally {
      second.close();
    }
    db.close();
    db = openDatabase(filename);
    app = createApp(db);
    await check('redeem', code).expect(409);
    await cancel().expect(409);
  });

  it('allows either cancellation or admission to win a race, never both', async () => {
    const code = await scan();
    const results = await Promise.all([cancel(), check('redeem', code)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const cancelled = results[0].status === 200;
    expect(db.prepare('SELECT seats_available FROM events WHERE id = 1').get()?.seats_available).toBe(cancelled ? 5 : 3);
    expect((await history()).body.bookings[0].redeemedTickets).toEqual(cancelled ? [] : [1]);
  });
});
