import type { DatabaseSync } from 'node:sqlite';
import { Router, type ErrorRequestHandler, type Request, type Response } from 'express';
import { cancelBooking, listBookings } from './bookings.js';
import { parseListOptions } from './pagination.js';

const SQLITE_BUSY = 5;

export const bookingWriteError: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) return next(error);
  if (error?.errcode === SQLITE_BUSY) {
    return response.status(503).json({ error: 'The booking system is busy. Please try again.' });
  }
  response.status(500).json({ error: 'Could not save the booking.' });
};

export function createBookingsRouter(db: DatabaseSync) {
  const router = Router();

  router.get('/me', (request, response) => {
    const parsed = parseListOptions(request.query, 'bookings');
    if ('error' in parsed) return response.status(400).json(parsed);
    response.set('Cache-Control', 'no-store').json(listBookings(db, response.locals.user.id, parsed.options));
  });

  router.post('/:id/cancel', (request: Request, response: Response) => {
    const id = Number(request.params.id);
    if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== request.params.id) {
      return response.status(400).json({ error: 'Invalid booking ID.' });
    }
    const { status, ...body } = cancelBooking(db, response.locals.user.id, id);
    response.status(status).json(body);
  }, bookingWriteError);

  return router;
}
