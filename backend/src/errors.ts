import type { ErrorRequestHandler, Response } from 'express';

export const errorStatus = {
  BAD_REQUEST: 400, INVALID_JSON: 400, INVALID_PATH: 400,
  UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404, ROUTE_NOT_FOUND: 404,
  CONFLICT: 409, PAYLOAD_TOO_LARGE: 413, UNSUPPORTED_ENCODING: 415,
  UNPROCESSABLE_ENTITY: 422, RATE_LIMITED: 429,
  INTERNAL_ERROR: 500, BOOKING_FAILED: 500, TICKET_FAILED: 500, DATABASE_BUSY: 503,
} as const;

type ErrorCode = keyof typeof errorStatus;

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

const failures = {
  INTERNAL_ERROR: 'Internal server error.',
  BOOKING_FAILED: 'Could not save the booking.',
  TICKET_FAILED: 'Could not process the ticket.',
};

function publicError(error: unknown, fallback: keyof typeof failures): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Error) {
    if ('errcode' in error && error.errcode === 5) {
      return new ApiError('DATABASE_BUSY', 'The booking system is busy. Please try again.');
    }
    if (error instanceof URIError && 'status' in error && error.status === 400) {
      return new ApiError('INVALID_PATH', 'Invalid URL encoding.');
    }
    // Express parser messages can contain private request data.
    if ('type' in error) {
      switch (error.type) {
        case 'entity.parse.failed': return new ApiError('INVALID_JSON', 'Malformed JSON body.');
        case 'entity.too.large': return new ApiError('PAYLOAD_TOO_LARGE', 'Request body too large.');
        case 'charset.unsupported':
        case 'encoding.unsupported': return new ApiError('UNSUPPORTED_ENCODING', 'Unsupported request encoding.');
        case 'request.aborted':
        case 'request.size.invalid': return new ApiError('BAD_REQUEST', 'Invalid request body.');
      }
    }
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
