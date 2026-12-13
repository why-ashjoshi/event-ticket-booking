import { randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

// Omit 0, O, 1 and I to make references easier to read aloud and type.
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const referenceFormat = /^BK(?:-[A-HJ-NP-Z2-9]{4}){3}$/;

function group() {
  return Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('');
}

// Both the schema upgrade and checkout hold a write lock until the reference is saved.
export function allocateReference(db: DatabaseSync) {
  const exists = db.prepare('SELECT 1 FROM bookings WHERE booking_reference = ?');
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = `BK-${group()}-${group()}-${group()}`;
    if (!exists.get(candidate)) return candidate;
  }
  throw new Error('Could not allocate a unique booking reference.');
}
