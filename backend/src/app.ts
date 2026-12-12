import type { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { hashPassword } from './password.js';

export function createApp(db: DatabaseSync) {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_request, response) => {
    db.prepare('SELECT 1').get();
    response.json({ status: 'ok' });
  });

  app.post('/api/auth/register', async (request, response) => {
    const { email, password } = request.body;
    const passwordHash = await hashPassword(password);
    const user = db.prepare(`
      INSERT INTO users (email, password_hash) VALUES (?, ?)
      RETURNING id, email, role
    `).get(email, passwordHash);

    response.status(201).json({ user });
  });

  return app;
}
