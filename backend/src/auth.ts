import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { ApiError } from './errors.js';
import { hashPassword, verifyPassword } from './password.js';
import { rateLimit } from './rate-limit.js';
import { issueToken } from './tokens.js';

function parseCredentials(body: { email?: unknown; password?: unknown } = {}) {
  const { email, password } = body;
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return { error: 'Enter a valid email address.' };
  }
  if (typeof password !== 'string' || !password.trim()) {
    return { error: 'A password is required.' };
  }
  return { email: email.trim().toLowerCase(), password };
}

export function createAuthRouter(db: DatabaseSync, signingKey: Buffer) {
  const router = Router();

  router.post('/register', rateLimit(db, 'register'), async (request, response) => {
    if (request.body?.role !== undefined) {
      throw new ApiError('BAD_REQUEST', 'Roles are assigned by the server.');
    }
    const credentials = parseCredentials(request.body);
    if (credentials.error !== undefined) throw new ApiError('BAD_REQUEST', credentials.error);

    const passwordHash = await hashPassword(credentials.password);
    const user = db.prepare(`
      INSERT INTO users (email, password_hash) VALUES (?, ?)
      ON CONFLICT(email) DO NOTHING
      RETURNING id, email, role
    `).get(credentials.email, passwordHash);

    if (!user) {
      throw new ApiError('CONFLICT', 'This email is already registered.');
    }

    response.status(201).json({ user });
  });

  router.post('/login', rateLimit(db, 'login'), async (request, response) => {
    const credentials = parseCredentials(request.body);
    if (credentials.error !== undefined) throw new ApiError('BAD_REQUEST', credentials.error);

    const account = db.prepare(`
      SELECT id, email, role, password_hash FROM users WHERE email = ?
    `).get(credentials.email);
    const hash = account?.password_hash;
    const matches = await verifyPassword(credentials.password, typeof hash === 'string' ? hash : undefined);
    if (!account || !matches) {
      throw new ApiError('UNAUTHORIZED', 'Invalid email or password.');
    }

    const { id, email, role } = account;
    const token = await issueToken(String(id), signingKey);
    response.set('Cache-Control', 'no-store').json({ token, user: { id, email, role } });
  });

  return router;
}
