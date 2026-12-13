import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, it } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';

describe('single-server production build', () => {
  let db: ReturnType<typeof openDatabase>;
  let root: string;

  beforeEach(() => {
    db = openDatabase(':memory:');
    root = mkdtempSync(join(tmpdir(), '.eventmaxx-'));
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'index.html'), '<main>eventmaxx</main>');
    writeFileSync(join(root, 'assets', 'main.js'), 'console.log("ready")');
    writeFileSync(join(root, 'mark.svg'), '<svg/>');
  });

  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('serves the app and nested client routes only when enabled', async () => {
    await request(createApp(db)).get('/').expect(404);
    const server = request(createApp(db, undefined, root));
    for (const path of ['/', '/login', '/events?name=Music', '/admin/events/new']) {
      await server.get(path).expect(200, '<main>eventmaxx</main>');
    }
    await server.get('/assets/main.js').expect(200).expect('Content-Type', /javascript/);
    await server.get('/mark.svg').expect(200).expect('Content-Type', /image\/svg/);
  });

  it('keeps API errors, Swagger and missing assets out of the HTML fallback', async () => {
    const server = request(createApp(db, undefined, root));
    await server.get('/api/health').expect(200, { status: 'ok' });
    await server.get('/api/events').expect(401);
    await server.get('/api/unknown').set('Accept', 'text/html').expect(404).expect('Content-Type', /json/);
    await server.get('/assets/missing.js').expect(404);
    await server.get('/api-docs/swagger-ui.css').expect(200).expect('Content-Type', /css/);
    await server.get('/openapi.json').expect(200).expect('Content-Type', /json/);
    await server.post('/login').expect(404);
  });
});
