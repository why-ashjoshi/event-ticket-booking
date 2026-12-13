import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { bootstrapAdminFromEnv } from '../src/bootstrap-admin.js';
import { openDatabase } from '../src/database.js';

describe('Local admin setup', () => {
  let directory: string;
  let filename: string;
  let db: ReturnType<typeof openDatabase>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'ticket-admin-'));
    filename = join(directory, 'test.sqlite');
    db = openDatabase(filename);
  });

  afterEach(() => {
    if (db?.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  function promote(email: string) {
    return spawnSync(process.execPath, ['--import', 'tsx', 'src/promote-admin.ts', email], {
      env: { ...process.env, DATABASE_PATH: filename },
      encoding: 'utf8',
      windowsHide: true,
    });
  }

  it('promotes only the requested account and can be repeated', async () => {
    const app = createApp(db);
    const credentials = { email: 'organizer@example.com', password: 'TestPassword123!' };
    await request(app).post('/api/auth/register').send(credentials).expect(201);
    await request(app).post('/api/auth/register')
      .send({ ...credentials, email: 'member@example.com' }).expect(201);

    expect(promote(' Organizer@example.com ').status).toBe(0);
    expect(promote(credentials.email).status).toBe(0);
    const login = await request(app).post('/api/auth/login').send(credentials).expect(200);
    expect(login.body.user.role).toBe('admin');
    expect(db.prepare('SELECT role FROM users WHERE email = ?').get('member@example.com'))
      .toEqual({ role: 'user' });
  });

  it('reports an unknown email without creating an account', () => {
    const result = promote('missing@example.com');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Register this email before promoting it.');
    expect(db.prepare('SELECT id FROM users').all()).toEqual([]);
  });

  it('seeds a configured admin account idempotently from environment variables', async () => {
    await bootstrapAdminFromEnv(db, {});
    expect(db.prepare('SELECT id FROM users').all()).toEqual([]);

    await bootstrapAdminFromEnv(db, {
      ADMIN_EMAIL: ' Organizer@example.com ',
      ADMIN_PASSWORD: 'AdminPassword123!',
    });
    await bootstrapAdminFromEnv(db, {
      ADMIN_EMAIL: 'organizer@example.com',
      ADMIN_PASSWORD: 'DifferentPassword999!',
    });

    const app = createApp(db);
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'organizer@example.com', password: 'AdminPassword123!' })
      .expect(200);
    expect(login.body.user.role).toBe('admin');
  });
});
