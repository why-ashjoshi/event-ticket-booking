import type { DatabaseSync } from 'node:sqlite';
import type { Request, RequestHandler } from 'express';
import { ApiError } from './errors.js';
import { verifyToken } from './tokens.js';

export const requireAdmin: RequestHandler = (_request, response, next) => {
  if (response.locals.user?.role !== 'admin') {
    throw new ApiError('FORBIDDEN', 'Administrator access is required.');
  }
  next();
};

export async function bearerSession(request: Request, key: Buffer) {
  const authorization = request.get('Authorization') ?? '';
  const token = /^Bearer +([^\s]+)$/i.exec(authorization)?.[1];
  return token ? verifyToken(token, key) : undefined;
}

export function requireUser(db: DatabaseSync, signingKey: Buffer): RequestHandler {
  const findUser = db.prepare(`
    SELECT u.id, u.email, u.role FROM users u JOIN auth_sessions s ON s.user_id = u.id
    WHERE u.id = ? AND s.id = ? AND s.expires_at_ms > ?
  `);

  return async (request, response, next) => {
    const session = await bearerSession(request, signingKey);
    const user = session && findUser.get(session.userId, session.sessionId, Date.now());
    if (!user) {
      response.set('WWW-Authenticate', 'Bearer');
      throw new ApiError('UNAUTHORIZED', 'A valid access token is required.');
    }

    response.locals.user = user;
    next();
  };
}
