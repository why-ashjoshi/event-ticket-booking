import type { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './password.js';

/** Seeds a single configured admin account on startup when ADMIN_EMAIL and ADMIN_PASSWORD are provided. */
export async function bootstrapAdminFromEnv(
  db: DatabaseSync,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const email = env.ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  const password = env.ADMIN_PASSWORD ?? '';
  if (!email && !password) return;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Set ADMIN_EMAIL to a valid email address.');
  }
  if (!password.trim()) {
    throw new Error('Set ADMIN_PASSWORD to a non-empty password.');
  }
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) return;

  const passwordHash = await hashPassword(password);
  db.prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'admin') ON CONFLICT(email) DO NOTHING")
    .run(email, passwordHash);
}
