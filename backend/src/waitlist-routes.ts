import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { ApiError } from './errors.js';
import { leaveWaitlist, myWaitlist } from './waitlist.js';

export function createWaitlistRouter(db: DatabaseSync) {
  const router = Router();
  router.get('/me', (_request, response) => {
    const entries = myWaitlist(db, response.locals.user.id);
    response.set('Cache-Control', 'no-store').json({ entries });
  });
  router.delete('/:id', (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isSafeInteger(id) || id < 1 || String(id) !== request.params.id) {
      throw new ApiError('BAD_REQUEST', 'Invalid waitlist entry ID.');
    }
    leaveWaitlist(db, response.locals.user.id, id);
    response.status(204).end();
  });
  return router;
}
