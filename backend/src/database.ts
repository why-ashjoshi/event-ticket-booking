import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(filename: string): DatabaseSync {
  mkdirSync(dirname(filename), { recursive: true });
  return new DatabaseSync(filename, { enableForeignKeyConstraints: true });
}
