import type { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { createAnalyticsRouter } from './analytics.js';
import { createAuthRouter } from './auth.js';
import { requireUser } from './authentication.js';
import { createBookingsRouter } from './booking-routes.js';
import { createDocsRouter } from './docs/router.js';
import { ApiError, errorHandler, jsonBodyError } from './errors.js';
import { createEventsRouter } from './events.js';
import { createLogger, requestLogging } from './logging.js';
import { rateLimit } from './rate-limit.js';
import { loadSigningKey } from './tokens.js';
import { createWaitlistRouter } from './waitlist-routes.js';

export function createApp(db: DatabaseSync, log = createLogger()) {
  const app = express();
  app.use(requestLogging(log));
  app.use(createDocsRouter());

  function mount(prefix: string, router: express.Router) {
    // Express can restore baseUrl before an error response finishes.
    app.use(prefix, (_request, response, next) => {
      response.locals.routePrefix = prefix;
      next();
    }, router);
  }

  app.get('/api/health', (_request, response) => {
    db.prepare('SELECT 1').get();
    response.json({ status: 'ok' });
  });

  const signingKey = loadSigningKey();
  app.use('/api', rateLimit(db, 'api'), express.json(), jsonBodyError);
  mount('/api/auth', createAuthRouter(db, signingKey));
  app.use(['/api/events', '/api/bookings', '/api/admin', '/api/waitlist'], requireUser(db, signingKey));
  mount('/api/waitlist', createWaitlistRouter(db));
  mount('/api/admin/analytics', createAnalyticsRouter(db));
  mount('/api/events', createEventsRouter(db));
  mount('/api/bookings', createBookingsRouter(db));
  app.use(() => { throw new ApiError('ROUTE_NOT_FOUND', 'Route not found.'); });
  app.use(errorHandler());

  return app;
}
