import type { DatabaseSync } from 'node:sqlite';
import type { RequestHandler } from 'express';
import { verifyToken } from './tokens.js';

export const requireAdmin: RequestHandler = (_request, response, next) => {
  if (response.locals.user?.role !== 'admin') {
    return response.status(403).json({ error: 'Administrator access is required.' });
  }
  next();
};

export function requireUser(db: DatabaseSync, signingKey: Buffer): RequestHandler {
  const findUser = db.prepare('SELECT id, email, role FROM users WHERE id = ?');

  return async (request, response, next) => {
    const authorization = request.get('Authorization') ?? '';
    const token = /^Bearer +([^\s]+)$/i.exec(authorization)?.[1];
    const id = token && await verifyToken(token, signingKey);
    const user = id && findUser.get(id);
    if (!user) {
      return response.set('WWW-Authenticate', 'Bearer').status(401)
        .json({ error: 'A valid access token is required.' });
    }

    response.locals.user = user;
    next();
  };
}
