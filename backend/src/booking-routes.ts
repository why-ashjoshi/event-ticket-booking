import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { listBookings } from './bookings.js';

export function createBookingsRouter(db: DatabaseSync) {
  const router = Router();

  router.get('/me', (_request, response) => {
    const bookings = listBookings(db, response.locals.user.id);
    response.set('Cache-Control', 'no-store').json({ bookings });
  });

  return router;
}
