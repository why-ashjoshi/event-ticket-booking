import crypto from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';

// Omit 0, O, 1 and I to make references easier to read aloud and type.
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const referenceFormat = /^BK(?:-[A-HJ-NP-Z2-9]{4}){3}$/;

function group() {
  return Array.from({ length: 4 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
}

// Both the schema upgrade and checkout hold a write lock until the reference is saved.
function uniqueReference(exists: StatementSync) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = `BK-${group()}-${group()}-${group()}`;
    if (!exists.get(candidate)) return candidate;
  }
  throw new Error('Could not allocate a unique booking reference.');
}

function referenceLookup(db: DatabaseSync) {
  return db.prepare('SELECT 1 FROM bookings WHERE booking_reference = ?');
}

export function allocateReference(db: DatabaseSync) {
  return uniqueReference(referenceLookup(db));
}

export function backfillReferences(db: DatabaseSync) {
  const exists = referenceLookup(db);
  const assign = db.prepare('UPDATE bookings SET booking_reference = ? WHERE id = ?');
  // Each update removes one entry from the remaining NULL range of the reference index.
  const pending = db.prepare('SELECT id FROM bookings WHERE booking_reference IS NULL LIMIT 500');
  for (let batch = pending.all(); batch.length; batch = pending.all()) {
    for (const { id } of batch) assign.run(uniqueReference(exists), id);
  }
}
