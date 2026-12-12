import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { hashPassword } from './password.js';

export function createAuthRouter(db: DatabaseSync) {
  const router = Router();

  router.post('/register', async (request, response) => {
    const { email, password, role } = request.body ?? {};
    if (role !== undefined) {
      return response.status(400).json({ error: 'Roles are assigned by the server.' });
    }
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return response.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (typeof password !== 'string' || !password.trim()) {
      return response.status(400).json({ error: 'A password is required.' });
    }

    const passwordHash = await hashPassword(password);
    const user = db.prepare(`
      INSERT INTO users (email, password_hash) VALUES (?, ?)
      ON CONFLICT(email) DO NOTHING
      RETURNING id, email, role
    `).get(email.trim().toLowerCase(), passwordHash);

    if (!user) {
      return response.status(409).json({ error: 'This email is already registered.' });
    }

    response.status(201).json({ user });
  });

  return router;
}
