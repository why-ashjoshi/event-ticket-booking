import type { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { createAuthRouter } from './auth.js';
import { requireAdmin, requireUser } from './authentication.js';
import { createEventsRouter } from './events.js';
import { loadSigningKey } from './tokens.js';

export function createApp(db: DatabaseSync) {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_request, response) => {
    db.prepare('SELECT 1').get();
    response.json({ status: 'ok' });
  });

  const signingKey = loadSigningKey();
  app.use('/api/auth', createAuthRouter(db, signingKey));
  app.use(['/api/events', '/api/bookings'], requireUser(db, signingKey));
  app.use('/api/events', createEventsRouter(db));
  app.post('/api/events/:id/add-seats', requireAdmin);
  app.put('/api/events/:id', requireAdmin);
  app.delete('/api/events/:id', requireAdmin);

  return app;
}
