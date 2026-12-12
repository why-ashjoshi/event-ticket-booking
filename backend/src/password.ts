import { randomBytes, scrypt } from 'node:crypto';

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
  const key = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });

  // Keep the work factors alongside the salt so login can reproduce the hash.
  return ['scrypt', options.N, options.r, options.p, salt.toString('hex'), key.toString('hex')].join('$');
}
