import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const prefix = ['scrypt', options.N, options.r, options.p].join('$');

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt);
  return [prefix, salt.toString('hex'), key.toString('hex')].join('$');
}

export async function verifyPassword(password: string, storedHash: string | undefined): Promise<boolean> {
  const parts = storedHash?.split('$') ?? [];
  const validFormat = parts.length === 6 && parts.slice(0, 4).join('$') === prefix
    && /^[a-f0-9]{32}$/.test(parts[4]) && /^[a-f0-9]{128}$/.test(parts[5]);

  // Run scrypt for unknown accounts too, so a missing email gets the same work.
  const salt = validFormat ? Buffer.from(parts[4], 'hex') : randomBytes(16);
  const candidate = await deriveKey(password, salt);
  return validFormat && timingSafeEqual(candidate, Buffer.from(parts[5], 'hex'));
}
