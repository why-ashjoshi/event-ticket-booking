import type { DatabaseSync } from 'node:sqlite';
import { startSession } from '../src/sessions.js';
import { issueToken } from '../src/tokens.js';

// Seed a real revocable session for route tests that already created a user.
export function sessionToken(db: DatabaseSync, userId: number, key: Buffer) {
  return issueToken(String(userId), key, startSession(db, userId));
}
