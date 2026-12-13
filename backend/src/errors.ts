import type { ErrorRequestHandler, Response } from 'express';

export const errorStatus = {
  BAD_REQUEST: 400, INVALID_JSON: 400, INVALID_PATH: 400,
  UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404, ROUTE_NOT_FOUND: 404,
  CONFLICT: 409, PAYLOAD_TOO_LARGE: 413, UNSUPPORTED_ENCODING: 415,
  UNPROCESSABLE_ENTITY: 422, RATE_LIMITED: 429,
  INTERNAL_ERROR: 500, BOOKING_FAILED: 500, TICKET_FAILED: 500, DATABASE_BUSY: 503,
} as const;

type ErrorCode = keyof typeof errorStatus;
const SQLITE_BUSY = 5;

// Only construct this with messages intended for the client.
export class ApiError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
  }
}

// Booking and ticket operations return expected failures alongside their success results.
export function operationError(status: number, message: string) {
  switch (status) {
    case 400: return new ApiError('BAD_REQUEST', message);
    case 404: return new ApiError('NOT_FOUND', message);
    case 409: return new ApiError('CONFLICT', message);
    default: return new Error('Unexpected operation status.');
  }
}

export function sendResult(response: Response, { status, ...body }: { status: number; error?: string }) {
  if (body.error !== undefined) throw operationError(status, body.error);
  response.status(status).json(body);
}

// Handle parser errors before reaching the routes. The original message can include request data.
export const jsonBodyError: ErrorRequestHandler = (error, _request, _response, next) => {
  switch (error.type) {
    case 'entity.parse.failed': return next(new ApiError('INVALID_JSON', 'Malformed JSON body.'));
    case 'entity.too.large': return next(new ApiError('PAYLOAD_TOO_LARGE', 'Request body too large.'));
    case 'charset.unsupported':
    case 'encoding.unsupported': return next(new ApiError('UNSUPPORTED_ENCODING', 'Unsupported request encoding.'));
  }
  // Decompression errors carry a 400 status but no common parser type.
  if (error.status === 400) return next(new ApiError('BAD_REQUEST', 'Invalid request body.'));
  next(error);
};

const failures = {
  INTERNAL_ERROR: 'Internal server error.',
  BOOKING_FAILED: 'Could not save the booking.',
  TICKET_FAILED: 'Could not process the ticket.',
};

function publicError(error: unknown, fallback: keyof typeof failures): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Error && 'errcode' in error && error.errcode === SQLITE_BUSY) {
    return new ApiError('DATABASE_BUSY', 'The booking system is busy. Please try again.');
  }
  if (error instanceof URIError && 'status' in error && error.status === 400) {
    return new ApiError('INVALID_PATH', 'Invalid URL encoding.');
  }
  return new ApiError(fallback, failures[fallback]);
}

export function errorHandler(fallback: keyof typeof failures = 'INTERNAL_ERROR'): ErrorRequestHandler {
  return (error, _request, response, next) => {
    if (response.headersSent) return next(error);
    const { code, message } = publicError(error, fallback);
    if (code === 'DATABASE_BUSY') response.set('Retry-After', '1');
    response.set({ 'Cache-Control': 'no-store', 'X-Error-Code': code })
      .status(errorStatus[code]).json({ error: message });
  };
}
