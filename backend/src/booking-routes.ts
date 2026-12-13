import type { DatabaseSync } from 'node:sqlite';
import { Router, type ErrorRequestHandler, type Request, type Response } from 'express';
import QRCode from 'qrcode';
import { referenceFormat } from './booking-reference.js';
import { cancelBooking, listBookings } from './bookings.js';
import { parseListOptions } from './pagination.js';
import { ticketCode } from './tickets.js';

const SQLITE_BUSY = 5;

function operationError(message: string): ErrorRequestHandler {
  return (error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error?.errcode === SQLITE_BUSY) {
      return response.status(503).json({ error: 'The booking system is busy. Please try again.' });
    }
    response.status(500).json({ error: message });
  };
}

export const bookingWriteError = operationError('Could not save the booking.');
export const ticketError = operationError('Could not process the ticket.');

export function createBookingsRouter(db: DatabaseSync) {
  const router = Router();

  router.get('/me', (request, response) => {
    const query = request.query;
    const parsed = parseListOptions(query, 'bookings');
    if ('error' in parsed) return response.status(400).json(parsed);
    const raw = query.bookingReference;
    const reference = typeof raw === 'string' ? raw.trim().toUpperCase() : undefined;
    if (raw !== undefined && (!reference || !referenceFormat.test(reference))) {
      return response.status(400).json({ error: 'Provide one bookingReference such as BK-7K9M-P4RX-2W6H.' });
    }
    response.set('Cache-Control', 'no-store').json(listBookings(db, response.locals.user.id, parsed.options, reference));
  });

  router.param('id', (request, response, next) => {
    const id = Number(request.params.id);
    if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== request.params.id) {
      return response.status(400).json({ error: 'Invalid booking ID.' });
    }
    response.locals.bookingId = id;
    next();
  });

  router.get('/:id/tickets/:ticketNumber/qr', async (request: Request, response: Response) => {
    response.set('Cache-Control', 'private, no-store');
    const ticketNumber = Number(request.params.ticketNumber);
    if (!Number.isSafeInteger(ticketNumber) || ticketNumber <= 0 || String(ticketNumber) !== request.params.ticketNumber) {
      return response.status(400).json({ error: 'Invalid ticket number.' });
    }
    const result = ticketCode(db, response.locals.user.id, response.locals.bookingId, ticketNumber);
    if (result.error !== undefined) return response.status(result.status).json({ error: result.error });
    const png = await QRCode.toBuffer(result.code, { type: 'png', errorCorrectionLevel: 'M', scale: 8, margin: 4 });
    response.set('Content-Disposition', 'inline; filename="' + result.label + '.png"').type('png').send(png);
  }, ticketError);

  router.post('/:id/cancel', (request: Request, response: Response) => {
    const { status, ...body } = cancelBooking(db, response.locals.user.id, response.locals.bookingId);
    response.status(status).json(body);
  }, bookingWriteError);

  return router;
}
