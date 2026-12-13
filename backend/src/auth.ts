import type { DatabaseSync } from 'node:sqlite';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { bearerSession, requireUser } from './authentication.js';
import { ApiError } from './errors.js';
import { hashPassword, verifyPassword } from './password.js';
import { rateLimit } from './rate-limit.js';
import { revokeByCookie, rotateSession, startSession } from './sessions.js';
import { issueToken } from './tokens.js';

const cookieName = 'refreshToken';

function refreshCookie(request: Request) {
  const prefix = cookieName + '=';
  const matches = request.get('Cookie')?.split(';').map(part => part.trim())
    .filter(part => part.startsWith(prefix));
  if (matches?.length !== 1) return;
  const value = matches[0].slice(prefix.length);
  if (/^[A-Za-z0-9_-]{43}$/.test(value)) return value;
}

// Browser requests that can set, replace or clear the cookie must come from this origin.
const sameOrigin: RequestHandler = (request, _response, next) => {
  const origin = request.get('Origin');
  const site = request.get('Sec-Fetch-Site');
  const protocol = process.env.NODE_ENV === 'production' ? 'https' : request.protocol;
  if ((origin !== undefined && origin !== protocol + '://' + request.get('Host')) ||
      (site !== undefined && site !== 'same-origin' && site !== 'none')) {
    throw new ApiError('FORBIDDEN', 'A same-origin request is required.');
  }
  next();
};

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
  const cookieOptions = {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/api/auth',
  } as const;

  async function sendSession(response: Response, user: Record<string, unknown>, credential: ReturnType<typeof startSession>) {
    const token = await issueToken(String(user.id), signingKey, credential);
    response.cookie(cookieName, credential.refreshToken, {
      ...cookieOptions, maxAge: credential.expiresAt - Date.now(),
    });
    response.set('Cache-Control', 'no-store').json({ token, user });
  }

  function clearCookie(response: Response) {
    response.clearCookie(cookieName, cookieOptions).set('Cache-Control', 'no-store');
  }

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

  router.post('/login', sameOrigin, rateLimit(db, 'login'), async (request, response) => {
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
    const credential = startSession(db, Number(id), refreshCookie(request));
    await sendSession(response, { id, email, role }, credential);
  });

  router.post('/refresh', sameOrigin, rateLimit(db, 'refresh'), async (request, response) => {
    const token = refreshCookie(request);
    const rotated = token && rotateSession(db, token);
    if (!rotated) {
      clearCookie(response);
      throw new ApiError('UNAUTHORIZED', 'Please sign in again.');
    }
    await sendSession(response, rotated.user, rotated.credential);
  });

  router.post('/logout', sameOrigin, async (request, response) => {
    const token = refreshCookie(request);
    if (!token || !revokeByCookie(db, token)) {
      const session = await bearerSession(request, signingKey);
      if (session) {
        db.prepare('DELETE FROM auth_sessions WHERE id = ? AND user_id = ?')
          .run(session.sessionId, session.userId);
      }
    }
    clearCookie(response);
    response.status(204).end();
  });

  router.post('/logout-all', sameOrigin, requireUser(db, signingKey), (_request, response) => {
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(response.locals.user.id);
    clearCookie(response);
    response.status(204).end();
  });

  return router;
}
