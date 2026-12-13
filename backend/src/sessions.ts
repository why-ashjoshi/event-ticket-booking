import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { writeTransaction } from './database.js';

const sessionLifetime = 7 * 24 * 60 * 60_000;

function digest(token: string) {
  return createHash('sha256').update(token).digest();
}

function newCredential(db: DatabaseSync, sessionId: string, expiresAt: number) {
  const refreshToken = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO refresh_tokens (token_hash, session_id) VALUES (?, ?)')
    .run(digest(refreshToken), sessionId);
  return { sessionId, expiresAt, refreshToken };
}

export function revokeByCookie(db: DatabaseSync, token: string) {
  return db.prepare(`
    DELETE FROM auth_sessions WHERE id = (SELECT session_id FROM refresh_tokens WHERE token_hash = ?)
  `).run(digest(token)).changes;
}

export function startSession(db: DatabaseSync, userId: number, previous?: string) {
  return writeTransaction(db, () => {
    const now = Date.now();
    db.prepare('DELETE FROM auth_sessions WHERE expires_at_ms <= ?').run(now);
    if (previous) revokeByCookie(db, previous);
    const id = randomUUID();
    // The cookie, stored session and JWT must share the same whole-second deadline.
    const expiresAt = Math.floor((now + sessionLifetime) / 1000) * 1000;
    db.prepare('INSERT INTO auth_sessions (id, user_id, expires_at_ms) VALUES (?, ?, ?)')
      .run(id, userId, expiresAt);
    return newCredential(db, id, expiresAt);
  });
}

export function rotateSession(db: DatabaseSync, token: string) {
  return writeTransaction(db, () => {
    const now = Date.now();
    const hash = digest(token);
    const current = db.prepare(`
      SELECT s.id AS sessionId, s.expires_at_ms AS expiresAt, r.used_at_ms,
        u.id, u.email, u.role
      FROM refresh_tokens r JOIN auth_sessions s ON s.id = r.session_id
      JOIN users u ON u.id = s.user_id WHERE r.token_hash = ?
    `).get(hash);
    if (!current) return;
    const { sessionId, expiresAt, used_at_ms, ...user } = current;
    if (used_at_ms !== null || Number(expiresAt) <= now) {
      // Commit revocation before the route returns 401. Throwing here would roll it back.
      db.prepare('DELETE FROM auth_sessions WHERE id = ?').run(sessionId);
      return;
    }
    db.prepare('UPDATE refresh_tokens SET used_at_ms = ? WHERE token_hash = ?').run(now, hash);
    return { user, credential: newCredential(db, String(sessionId), Number(expiresAt)) };
  });
}
