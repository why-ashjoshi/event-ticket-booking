import type { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { createAnalyticsRouter } from './analytics.js';
import { createAuthRouter } from './auth.js';
import { requireUser } from './authentication.js';
import { createBookingsRouter } from './booking-routes.js';
import { createDocsRouter } from './docs/router.js';
import { createEventsRouter } from './events.js';
import { rateLimit } from './rate-limit.js';
import { loadSigningKey } from './tokens.js';

export function createApp(db: DatabaseSync) {
  const app = express();
  app.use(createDocsRouter());

  app.get('/api/health', (_request, response) => {
    db.prepare('SELECT 1').get();
    response.json({ status: 'ok' });
  });

  const signingKey = loadSigningKey();
  app.use('/api', rateLimit(db, 'api'), express.json());
  app.use('/api/auth', createAuthRouter(db, signingKey));
  app.use(['/api/events', '/api/bookings', '/api/admin'], requireUser(db, signingKey));
  app.use('/api/admin/analytics', createAnalyticsRouter(db));
  app.use('/api/events', createEventsRouter(db));
  app.use('/api/bookings', createBookingsRouter(db));

  return app;
}
