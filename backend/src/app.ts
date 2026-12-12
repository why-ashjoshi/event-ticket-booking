import type { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { createAuthRouter } from './auth.js';

export function createApp(db: DatabaseSync) {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_request, response) => {
    db.prepare('SELECT 1').get();
    response.json({ status: 'ok' });
  });

  app.use('/api/auth', createAuthRouter(db));

  return app;
}
