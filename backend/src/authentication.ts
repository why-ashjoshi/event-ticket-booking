import type { DatabaseSync } from 'node:sqlite';
import type { RequestHandler } from 'express';
import { ApiError } from './errors.js';
import { verifyToken } from './tokens.js';

export const requireAdmin: RequestHandler = (_request, response, next) => {
  if (response.locals.user?.role !== 'admin') {
    throw new ApiError('FORBIDDEN', 'Administrator access is required.');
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
      response.set('WWW-Authenticate', 'Bearer');
      throw new ApiError('UNAUTHORIZED', 'A valid access token is required.');
    }

    response.locals.user = user;
    next();
  };
}
