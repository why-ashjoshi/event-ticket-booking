import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';

describe('Demo catalogue', () => {
  const demo = { seedDemoEvents: true };
  let directory: string;
  let filename: string;
  let db: ReturnType<typeof openDatabase>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'eventmaxx-demo-'));
    filename = join(directory, 'events.sqlite');
  });

  afterEach(() => {
    vi.useRealTimers();
    if (db?.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('lists six distinct upcoming events and lets an ordinary buyer book one', async () => {
    db = openDatabase(filename, demo);
    const app = createApp(db);
    const credentials = { email: 'buyer@example.test', password: 'example-password' };
    await request(app).post('/api/auth/register').send(credentials).expect(201);
    const login = await request(app).post('/api/auth/login').send(credentials).expect(200);
    const auth = 'Bearer ' + login.body.token;
    const { body } = await request(app).get('/api/events').set('Authorization', auth).expect(200);
    const events: { id: number; eventCode: string; category: string; ticketPrice: number; seatsAvailable: number }[] = body.events;
    expect(events).toHaveLength(6);
    expect(new Set(events.map(e => e.eventCode)).size).toBe(6);
    expect(new Set(events.map(e => e.category)).size).toBe(6);
    expect(events.some(e => e.ticketPrice === 0 && e.seatsAvailable > 0)).toBe(true);
    expect(events.filter(e => e.seatsAvailable === 0)).toHaveLength(1);
    const first = events[0];
    const receipt = await request(app).post('/api/events/' + first.id + '/book')
      .set('Authorization', auth).send({ tickets: 2 }).expect(201);
    expect(receipt.body.seatsAvailable).toBe(first.seatsAvailable - 2);
    db.close();
    db = openDatabase(filename, demo);
    expect(db.prepare('SELECT seats_available FROM events WHERE id = ?').get(first.id))
      .toEqual({ seats_available: first.seatsAvailable - 2 });
  });

  it('uses the creation date of each fresh database, even across a year boundary', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const year of [2030, 2035]) {
      vi.setSystemTime(new Date(year + '-12-31T23:59:00+05:30'));
      db = openDatabase(join(directory, year + '.sqlite'), demo);
      expect(db.prepare('SELECT count(*) AS upcoming FROM events WHERE starts_at_ms > ?').get(Date.now()))
        .toEqual({ upcoming: 6 });
      db.close();
    }
  });

  it('keeps admin edits and never recreates deleted events on restart', () => {
    db = openDatabase(filename, demo);
    expect(db.prepare("UPDATE events SET name = 'Edited' WHERE id = 1").run().changes).toBe(1);
    db.exec('DELETE FROM events WHERE id <> 1');
    db.close();
    db = openDatabase(filename, demo);
    expect(db.prepare('SELECT name FROM events').all()).toEqual([{ name: 'Edited' }]);
    db.exec('DELETE FROM events');
    db.close();
    db = openDatabase(filename, demo);
    expect(db.prepare('SELECT id FROM events').all()).toEqual([]);
  });

  it('leaves local databases empty by default and skips existing databases', () => {
    db = openDatabase(filename);
    expect(db.prepare('SELECT id FROM events').all()).toEqual([]);
    db.close();
    db = openDatabase(filename, demo);
    expect(db.prepare('SELECT id FROM events').all()).toEqual([]);
  });
});
