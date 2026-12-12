import { randomBytes } from 'node:crypto';
import { SignJWT } from 'jose';

const issuer = 'event-ticket-booking';
const audience = 'booking-api';

export function loadSigningKey(): Buffer {
  const secret = process.env.JWT_SECRET;
  if (secret === undefined && process.env.NODE_ENV !== 'production') {
    return randomBytes(32);
  }
  if (!secret || Buffer.byteLength(secret.trim()) < 32) {
    throw new Error('Set JWT_SECRET to a random secret of at least 32 bytes.');
  }
  return Buffer.from(secret);
}

export function issueToken(userId: string, key: Buffer): Promise<string> {
  return new SignJWT()
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);
}
