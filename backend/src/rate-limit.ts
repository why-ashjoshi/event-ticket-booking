import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { RequestHandler } from 'express';

const windowMs = 60_000;
const limits = { api: 100, login: 10, register: 5, booking: 10 };

export function rateLimit(db: DatabaseSync, scope: keyof typeof limits): RequestHandler {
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
  const cleanUp = db.prepare('DELETE FROM rate_limits WHERE resets_at_ms <= ?');
  let nextCleanup = 0;

  return (request, response, next) => {
    const client = scope === 'booking'
      ? String(response.locals.user.id)
      : createHash('sha256').update(request.ip ?? 'unknown').digest('hex');
    const now = Date.now();
    let counter;
    try {
      if (scope === 'api' && now >= nextCleanup) {
        cleanUp.run(now);
        nextCleanup = now + windowMs;
      }
      counter = countRequest.get({ scope, client, limit, now, reset: now + windowMs });
    } catch (error) {
      if (error instanceof Error && 'errcode' in error && error.errcode === 5) {
        return response.set('Retry-After', '1').status(503)
          .json({ error: 'The booking system is busy. Please try again.' });
      }
      throw error;
    }
    if (!counter) throw new Error('No request count returned.');
    const hits = Number(counter.hits);
    const reset = Math.ceil((Number(counter.resets_at_ms) - now) / 1000);
    response.set({
      'RateLimit-Limit': String(limit),
      'RateLimit-Remaining': String(Math.max(0, limit - hits)),
      'RateLimit-Reset': String(reset),
    });
    if (hits > limit) {
      return response.set('Retry-After', String(reset)).set('Cache-Control', 'no-store')
        .status(429).json({ error: 'Too many requests. Please try again later.' });
    }
    next();
  };
}
