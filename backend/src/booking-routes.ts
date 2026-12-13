import type { DatabaseSync } from 'node:sqlite';
import { Router, type Request, type Response } from 'express';
import QRCode from 'qrcode';
import { referenceFormat } from './booking-reference.js';
import { cancelBooking, listBookings } from './bookings.js';
import { ApiError, errorHandler, operationError, sendResult } from './errors.js';
import { parseListOptions } from './pagination.js';
import { ticketCode } from './tickets.js';

export function createBookingsRouter(db: DatabaseSync) {
  const router = Router();

  router.get('/me', (request, response) => {
    const query = request.query;
    const parsed = parseListOptions(query, 'bookings');
    if ('error' in parsed) throw new ApiError('BAD_REQUEST', parsed.error);
    const raw = query.bookingReference;
    const reference = typeof raw === 'string' ? raw.trim().toUpperCase() : undefined;
    if (raw !== undefined && (!reference || !referenceFormat.test(reference))) {
      throw new ApiError('BAD_REQUEST', 'Provide one bookingReference such as BK-7K9M-P4RX-2W6H.');
    }
    response.set('Cache-Control', 'no-store').json(listBookings(db, response.locals.user.id, parsed.options, reference));
  });

  router.param('id', (request, response, next) => {
    const id = Number(request.params.id);
    if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== request.params.id) {
      throw new ApiError('BAD_REQUEST', 'Invalid booking ID.');
    }
    response.locals.bookingId = id;
    next();
  });

  router.get('/:id/tickets/:ticketNumber/qr', async (request: Request, response: Response) => {
    response.set('Cache-Control', 'private, no-store');
    const ticketNumber = Number(request.params.ticketNumber);
    if (!Number.isSafeInteger(ticketNumber) || ticketNumber <= 0 || String(ticketNumber) !== request.params.ticketNumber) {
      throw new ApiError('BAD_REQUEST', 'Invalid ticket number.');
    }
    const result = ticketCode(db, response.locals.user.id, response.locals.bookingId, ticketNumber);
    if (result.error !== undefined) throw operationError(result.status, result.error);
    const png = await QRCode.toBuffer(result.code, { type: 'png', errorCorrectionLevel: 'M', scale: 8, margin: 4 });
    response.set('Content-Disposition', 'inline; filename="' + result.label + '.png"').type('png').send(png);
  }, errorHandler('TICKET_FAILED'));

  router.post('/:id/cancel', (request: Request, response: Response) => {
    const result = cancelBooking(db, response.locals.user.id, response.locals.bookingId);
    sendResult(response, result);
  }, errorHandler('BOOKING_FAILED'));

  return router;
}
