import SwaggerParser from '@apidevtools/swagger-parser';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';

describe('API documentation', () => {
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    db = openDatabase(':memory:');
    app = createApp(db);
  });

  afterEach(() => db.close());

  async function document() {
    const result = await request(app).get('/openapi.json').expect(200).expect('Content-Type', /json/);
    return result.body;
  }

  it('serves Swagger UI and its assets locally without consuming the API quota', async () => {
    const page = await request(app).get('/api-docs').expect(200).expect('Content-Type', /html/);
    expect(page.text).toContain('SwaggerUIBundle');
    expect(page.text).toContain('/openapi.json');
    expect(page.text).not.toMatch(/(?:href|src)="https?:/);
    await request(app).get('/api-docs/swagger-ui.css').expect(200).expect('Content-Type', /css/);
    await request(app).get('/api-docs/swagger-ui-bundle.js').expect(200).expect('Content-Type', /javascript/);
    await document();
    await request(app).get('/api/events').expect(401).expect('RateLimit-Remaining', '99');
  });

  it('publishes a valid OpenAPI document for every operation with its access requirements', async () => {
    const spec = await document();
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.components.securitySchemes.bearerAuth).toMatchObject({
      type: 'http', scheme: 'bearer', bearerFormat: 'JWT',
    });
    const expected = [
      'GET /api/health', 'POST /api/auth/register', 'POST /api/auth/login',
      'POST /api/auth/refresh', 'POST /api/auth/logout', 'POST /api/auth/logout-all',
      'GET /api/events', 'GET /api/events/search', 'POST /api/events',
      'PUT /api/events/{id}', 'DELETE /api/events/{id}', 'POST /api/events/{id}/add-seats',
      'POST /api/events/{id}/book', 'GET /api/bookings/me', 'POST /api/bookings/{id}/cancel',
      'GET /api/bookings/{id}/tickets/{ticketNumber}/qr',
      'POST /api/events/{id}/tickets/verify', 'POST /api/events/{id}/tickets/redeem',
      'GET /api/admin/analytics',
      'POST /api/events/{id}/waitlist', 'GET /api/waitlist/me', 'DELETE /api/waitlist/{id}',
    ];
    const operationIds = new Set<string>();
    for (const entry of expected) {
      const [verb, path] = entry.split(' ');
      const operation = spec.paths[path][verb.toLowerCase()];
      expect(operation.operationId).toBeTruthy();
      expect(operation.responses[500]).toBeDefined();
      if (operation.requestBody) {
        expect(operation.responses[413]).toBeDefined();
        expect(operation.responses[415]).toBeDefined();
      }
      for (const status of Object.keys(operation.responses)) {
        const headers = operation.responses[status].headers;
        expect(headers?.['X-Request-Id']?.schema).toMatchObject({ type: 'string', format: 'uuid' });
        if (Number(status) >= 400) {
          expect(headers['X-Error-Code'].schema.type).toBe('string');
          expect(headers['Cache-Control'].schema.example).toBe('no-store');
        } else {
          expect(headers?.['X-Error-Code']).toBeUndefined();
        }
      }
      operationIds.add(operation.operationId);
      const publicRoute = ['/api/health', '/api/auth/register', '/api/auth/login'].includes(path);
      const auth = operation.security ?? spec.security;
      if (path === '/api/auth/refresh') expect(auth).toEqual([{ refreshCookie: [] }]);
      else if (path === '/api/auth/logout') expect(auth).toEqual([{ refreshCookie: [] }, { bearerAuth: [] }, {}]);
      else expect(auth).toEqual(publicRoute ? [] : [{ bearerAuth: [] }]);
      if (!publicRoute && path !== '/api/auth/logout') expect(operation.responses[401]).toBeDefined();
      if (path !== '/api/health') {
        expect(operation.responses[429]).toBeDefined();
        expect(operation.responses[503]).toBeDefined();
      }
      if (path.startsWith('/api/events') && verb !== 'GET' && !path.endsWith('/book') && !path.endsWith('/waitlist')) {
        expect(operation.responses[403]).toBeDefined();
      }
    }
    expect(operationIds.size).toBe(expected.length);
    expect(spec.components.securitySchemes.refreshCookie).toMatchObject({
      type: 'apiKey', in: 'cookie', name: 'refreshToken',
    });
    for (const operation of ['login', 'refresh', 'logout', 'logout-all']) {
      const responses = spec.paths['/api/auth/' + operation].post.responses;
      expect((responses[200] ?? responses[204]).headers['Set-Cookie']).toBeDefined();
    }
    await SwaggerParser.validate(spec, { resolve: { external: false } });
  });

  it('describes every search filter, retry headers and both successful checkout statuses', async () => {
    const spec = await document();
    await SwaggerParser.dereference(spec, { resolve: { external: false } });
    const search = spec.paths['/api/events/search'].get;
    expect(search.parameters.map((p: { name: string }) => p.name).sort()).toEqual([
      'category', 'fromDate', 'limit', 'maxPrice', 'minPrice', 'name', 'order', 'page', 'sortBy', 'toDate', 'venue',
    ]);
    const book = spec.paths['/api/events/{id}/book'].post;
    expect(book.parameters).toContainEqual(expect.objectContaining({ name: 'Idempotency-Key', in: 'header' }));
    for (const status of [200, 201, 400, 401, 404, 409, 429, 500, 503]) {
      expect(book.responses[status].content['application/json'].schema).toBeDefined();
    }
    expect(book.responses[429].headers['Retry-After']).toBeDefined();
    expect(book.responses[201].headers['RateLimit-Remaining']).toBeDefined();
    expect(spec.paths['/api/events/{id}'].delete.responses[204].content).toBeUndefined();
  });

  it('documents optional pagination, sorting and validation on each list operation', async () => {
    const spec = await document();
    await SwaggerParser.dereference(spec, { resolve: { external: false } });
    for (const path of ['/api/events', '/api/events/search', '/api/bookings/me']) {
      const operation = spec.paths[path].get;
      const fields = operation.parameters.map((param: { name: string }) => param.name);
      expect(fields).toEqual(expect.arrayContaining(['page', 'limit', 'sortBy', 'order']));
      expect(operation.responses[400]).toBeDefined();
      const schema = operation.responses[200].content['application/json'].schema;
      expect(schema.required).not.toContain('pagination');
      expect(schema.properties.pagination.required).toEqual(expect.arrayContaining(['page', 'limit', 'total', 'totalPages']));
    }
  });

  it('documents the admin dashboard, its filters, permissions and metrics', async () => {
    const spec = await document();
    await SwaggerParser.dereference(spec, { resolve: { external: false } });
    const operation = spec.paths['/api/admin/analytics'].get;
    expect(operation.responses[403]).toBeDefined();
    expect(operation.responses[400]).toBeDefined();
    expect(operation.parameters.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining([
      'fromDate', 'toDate', 'category', 'page', 'limit', 'sortBy', 'order',
    ]));
    const dashboard = operation.responses[200].content['application/json'].schema;
    expect(dashboard.required).toEqual(expect.arrayContaining(['summary', 'popularEvents', 'events']));
    expect(dashboard.properties.summary.required).toEqual(expect.arrayContaining([
      'ticketsSold', 'revenue', 'occupancyRate', 'cancelledBookings', 'checkedIn', 'attendanceRate',
    ]));
  });

  it('describes PNG downloads, scanner requests and redeemed tickets in history', async () => {
    const spec = await document();
    await SwaggerParser.dereference(spec, { resolve: { external: false } });
    const qr = spec.paths['/api/bookings/{id}/tickets/{ticketNumber}/qr'].get;
    expect(qr.responses[200].content['image/png'].schema.format).toBe('binary');
    expect(spec.components.schemas.HistoryEntry.required).toContain('redeemedTickets');
    for (const action of ['verify', 'redeem']) {
      const op = spec.paths['/api/events/{id}/tickets/' + action].post;
      expect(op.requestBody.content['application/json'].schema.required).toContain('code');
      expect(op.responses[409]).toBeDefined();
    }
  });

  it('documents server-issued references on bookings, history and the buyer lookup', async () => {
    const spec = await document();
    const schemas = spec.components.schemas;
    for (const schema of [schemas.Booking, schemas.HistoryEntry]) {
      expect(schema.required).toContain('bookingReference');
      expect(schema.properties.bookingReference.readOnly).toBe(true);
    }
    const history = spec.paths['/api/bookings/me'].get;
    expect(history.parameters).toContainEqual(expect.objectContaining({ name: 'bookingReference', in: 'query' }));
    const example = spec.paths['/api/events/{id}/book'].post.responses[201].content['application/json'].example;
    expect(example.booking.bookingReference).toMatch(/^BK(?:-[A-HJ-NP-Z2-9]{4}){3}$/);
  });

  it('shows the booking status and available seats before and after cancellation', async () => {
    const spec = await document();
    const purchase = spec.paths['/api/events/{id}/book'].post.responses[201].content['application/json'].example;
    const cancellation = spec.paths['/api/bookings/{id}/cancel'].post.responses[200].content['application/json'].example;
    expect(purchase).toMatchObject({ booking: { status: 'confirmed', tickets: 2 }, seatsAvailable: 58 });
    expect(cancellation).toEqual({
      booking: { ...purchase.booking, status: 'cancelled' }, seatsAvailable: 60,
    });
  });

  it('runs the published request examples through checkout, retry, history and cancellation', async () => {
    const spec = await document();
    await SwaggerParser.dereference(spec, { resolve: { external: false } });
    const example = (path: string, method = 'post') =>
      spec.paths[path][method].requestBody.content['application/json'].example;
    await request(app).post('/api/auth/register').send(example('/api/auth/register')).expect(201);
    const login = await request(app).post('/api/auth/login').send(example('/api/auth/login')).expect(200);
    const auth = { Authorization: 'Bearer ' + login.body.token };
    const create = () => request(app).post('/api/events').set(auth).send(example('/api/events'));
    await create().expect(403);
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(login.body.user.id);
    const event = (await create().expect(201)).body.event;
    const url = '/api/events/' + event.id;
    await request(app).put(url).set(auth).send(example('/api/events/{id}', 'put')).expect(200);
    await request(app).post(url + '/add-seats').set(auth).send(example('/api/events/{id}/add-seats')).expect(200);
    const buy = () => request(app).post(url + '/book').set(auth).set('Idempotency-Key', 'demo-1')
      .send(example('/api/events/{id}/book'));
    const purchase = await buy().expect(201);
    await buy().expect(200, purchase.body);
    const history = await request(app).get('/api/bookings/me').set(auth).expect(200);
    expect(history.body.bookings[0]).toMatchObject({ ...purchase.body.booking, canCancel: true });
    await request(app).post('/api/bookings/' + purchase.body.booking.id + '/cancel').set(auth).expect(200);
  });
});
