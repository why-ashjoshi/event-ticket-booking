import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { cancelBooking, listBookings } from './bookings.js';

export function createBookingsRouter(db: DatabaseSync) {
  const router = Router();

  router.get('/me', (_request, response) => {
    const bookings = listBookings(db, response.locals.user.id);
    response.set('Cache-Control', 'no-store').json({ bookings });
  });

  router.post('/:id/cancel', (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== request.params.id) {
      return response.status(400).json({ error: 'Invalid booking ID.' });
    }
    try {
      const { status, ...body } = cancelBooking(db, response.locals.user.id, id);
      response.status(status).json(body);
    } catch (error) {
      if (error instanceof Error && 'errcode' in error && error.errcode === 5) {
        return response.status(503).json({ error: 'The booking system is busy. Please try again.' });
      }
      response.status(500).json({ error: 'Could not cancel the booking.' });
    }
  });

  return router;
}
