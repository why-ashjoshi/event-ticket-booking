import { randomBytes, randomUUID } from 'node:crypto';
import { errors, jwtVerify, SignJWT } from 'jose';

const issuer = 'event-ticket-booking';
const audience = 'booking-api';
const lifetimeSeconds = 15 * 60;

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

export function issueToken(userId: string, key: Buffer, session: { sessionId: string; expiresAt: number }): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ sid: session.sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(userId)
    .setJti(randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(Math.min(now + lifetimeSeconds, Math.floor(session.expiresAt / 1000)))
    .sign(key);
}

export async function verifyToken(token: string, key: Buffer) {
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: ['HS256'],
      issuer,
      audience,
      typ: 'JWT',
      requiredClaims: ['sub', 'exp', 'iat', 'sid', 'jti'],
      maxTokenAge: lifetimeSeconds,
    });
    const id = Number(payload.sub);
    if (Number.isSafeInteger(id) && id > 0 && String(id) === payload.sub && typeof payload.sid === 'string') {
      return { userId: id, sessionId: payload.sid };
    }
  } catch (error) {
    if (!(error instanceof errors.JOSEError)) throw error;
  }
}
