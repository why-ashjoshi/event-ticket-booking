import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { RequestHandler } from 'express';
import { ApiError } from './errors.js';

const windowMs = 60_000;
export const limits = { api: 100, login: 10, register: 5, booking: 10, refresh: 30 };
type Scope = keyof typeof limits;

function createCounter(db: DatabaseSync, scope: Scope) {
  const limit = limits[scope];
  // A single statement lets competing servers claim the last request slot atomically.
  const countRequest = db.prepare(`
    INSERT INTO rate_limits (scope, client, hits, resets_at_ms)
    VALUES (:scope, :client, 1, :reset)
    ON CONFLICT (scope, client) DO UPDATE SET
      hits = CASE WHEN resets_at_ms <= :now THEN 1 ELSE min(hits + 1, :limit + 1) END,
      resets_at_ms = CASE WHEN resets_at_ms <= :now THEN :reset ELSE resets_at_ms END
    RETURNING hits, resets_at_ms
  `);
  const cleanUp = scope === 'api' && db.prepare('DELETE FROM rate_limits WHERE resets_at_ms <= ?');
  let nextCleanup = 0;

  return (client: string, now: number) => {
    if (cleanUp && now >= nextCleanup) {
      cleanUp.run(now);
      nextCleanup = now + windowMs;
    }
    const row = countRequest.get({ scope, client, limit, now, reset: now + windowMs });
    if (!row) throw new Error('No request count returned.');
    return {
      hits: Number(row.hits),
      reset: Math.ceil((Number(row.resets_at_ms) - now) / 1000),
    };
  };
}

export function rateLimit(db: DatabaseSync, scope: Scope): RequestHandler {
  const count = createCounter(db, scope);
  const limit = limits[scope];
  return (request, response, next) => {
    const client = scope === 'booking'
      ? String(response.locals.user.id)
      : createHash('sha256').update(request.ip ?? 'unknown').digest('hex');
    const { hits, reset } = count(client, Date.now());
    response.set({
      'RateLimit-Limit': String(limit),
      'RateLimit-Remaining': String(Math.max(0, limit - hits)),
      'RateLimit-Reset': String(reset),
    });
    if (hits > limit) {
      response.set('Retry-After', String(reset));
      throw new ApiError('RATE_LIMITED', 'Too many requests. Please try again later.');
    }
    next();
  };
}
