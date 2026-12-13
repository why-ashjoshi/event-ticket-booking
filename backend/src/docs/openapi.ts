import type { OpenAPIV3 as API } from 'openapi-types';
import { errorStatus } from '../errors.js';
import { defaultLimit, listSettings, maxLimit } from '../pagination.js';
import { limits } from '../rate-limit.js';
import { hoursAfterStart, hoursBeforeStart } from '../tickets.js';
import { credentials, eventExample, positiveInteger, price, ref, referenceExample, schemas, text } from './schemas.js';

function body(name: keyof typeof schemas, example: object): API.RequestBodyObject {
  return { required: true, content: { 'application/json': { schema: ref(name), example } } };
}

function header(description: string): API.HeaderObject {
  return { description, schema: { type: 'integer', minimum: 0 } };
}
const requestHeaders: Record<string, API.HeaderObject> = {
  'X-Request-Id': {
    description: 'Server-generated identifier for correlating this response with its request log.',
    schema: { type: 'string', format: 'uuid' },
  },
};
const rateHeaders = {
  ...requestHeaders,
  'RateLimit-Limit': header('Maximum requests for the last limit checked.'),
  'RateLimit-Remaining': header('Requests left in that window.'),
  'RateLimit-Reset': header('Seconds until that window resets.'),
};

function result(description: string, name: keyof typeof schemas, example?: object): API.ResponseObject {
  return { description, headers: rateHeaders, content: { 'application/json': { schema: ref(name), example } } };
}

const errorHeaders: Record<string, API.HeaderObject> = {
  ...requestHeaders,
  'X-Error-Code': {
    description: 'Stable error identifier for client logic.',
    schema: { type: 'string', enum: Object.keys(errorStatus) },
  },
  'Cache-Control': { schema: { type: 'string', example: 'no-store' } },
};

function error(description: string, message = description, headers: API.ResponseObject['headers'] = rateHeaders) {
  return { ...result(description, 'Error', { error: message }), headers: { ...headers, ...errorHeaders } };
}

const serverErrors = {
  500: error('Internal server error.', undefined, {}),
  503: error('The booking system is busy. Please try again.', undefined, {
    'Retry-After': header('Seconds to wait before retrying.'),
  }),
};
const jsonErrors = {
  413: error('JSON body exceeds 100 KiB.', 'Request body too large.'),
  415: error('Unsupported request encoding.'),
};
const limited = {
  ...serverErrors,
  429: error('Request limit reached. Wait before retrying.', 'Too many requests. Please try again later.', {
    ...rateHeaders, 'Retry-After': header('Seconds to wait before retrying.'),
  }),
};
const signedIn: API.ResponsesObject = {
  ...limited,
  401: error('A valid access token is required.', undefined, {
    ...rateHeaders, 'WWW-Authenticate': { schema: { type: 'string', example: 'Bearer' } },
  }),
};
const admin = { ...signedIn, 403: error('Administrator access is required.') };
const eventAdmin = {
  ...admin, 400: error('Invalid event ID or fields.', 'Invalid event ID.'), 404: error('Event not found.'),
};
const bookingWrite = { ...signedIn, 500: error('Could not save the booking.') };
const cookieHeaders: Record<string, API.HeaderObject> = {
  ...rateHeaders,
  'Set-Cookie': {
    description: 'Rotates or clears the HttpOnly refreshToken cookie scoped to /api/auth. Secure in production.',
    schema: { type: 'string' },
  },
  'Cache-Control': { schema: { type: 'string', example: 'no-store' } },
};
const sessionResult = {
  ...result('15-minute bearer token and current account. The browser manages the refresh cookie.', 'Session'),
  headers: cookieHeaders,
};
const loggedOut = { description: 'Session revoked and refresh cookie cleared.', headers: cookieHeaders };
const originError = error('A same-origin request is required.');
const invalidCredentials = error('Invalid email or blank password.', 'Enter a valid email address.');
const upcoming = result('Upcoming events, including sold-out events. Earliest first by default.', 'EventList');
const invalidList = error('Invalid or repeated page, limit, sortBy or order.', 'page must be a positive whole number.');

// Follow one checkout through the same sequence as the README.
const created = { ...eventExample, id: 7, startsAt: '2035-05-21T13:00:00.000Z' };
const edit = { venue: 'Pune Concert Hall' };
const updated = { ...created, ...edit };
const addition = { seats: 10 };
const expanded = { ...updated, seatsAvailable: updated.seatsAvailable + addition.seats };
const order = { tickets: 2 };
const queueEntry = {
  id: 4, eventId: created.id, eventCode: created.eventCode, name: created.name, startsAt: created.startsAt,
  tickets: 1, ticketPrice: created.ticketPrice, joinedAt: '2035-05-16T09:00:00.000Z', position: 1,
};
const booking = {
  id: 12, bookingReference: referenceExample, userId: 1, eventId: created.id, ...order, ticketPrice: created.ticketPrice,
  totalPrice: created.ticketPrice * order.tickets, bookedAt: '2035-05-15T10:00:00.000Z', status: 'confirmed',
};
const purchase = { booking, seatsAvailable: expanded.seatsAvailable - order.tickets };
const cancellation = { booking: { ...booking, status: 'cancelled' }, seatsAvailable: expanded.seatsAvailable };

const sales = {
  confirmedBookings: 1, cancelledBookings: 0, ticketsSold: 2, ticketsCancelled: 0,
  revenue: 999.9, capacity: 60, seatsAvailable: 58, occupancyRate: 3.33, cancellationRate: 0,
  checkedIn: 1, attendanceRate: 50,
};
const show = { eventId: created.id, eventCode: created.eventCode, name: created.name };
const dashboardExample = {
  generatedAt: '2035-05-21T12:30:00.000Z', currency: 'INR',
  summary: { totalEvents: 1, upcomingEvents: 1, ...sales },
  popularEvents: [{ ...show, ticketsSold: sales.ticketsSold }],
  events: [{ ...show, venue: updated.venue, category: created.category, startsAt: created.startsAt, ...sales }],
};

function id(description: string): API.ParameterObject {
  return { name: 'id', in: 'path', required: true, description, schema: positiveInteger };
}
const eventId = id('Event ID from the event list.');
function checkIn(action: 'verify' | 'redeem'): API.OperationObject {
  const redeem = action === 'redeem';
  const example = {
    bookingReference: referenceExample, eventId: created.id, tickets: 2, ticketNumber: 1,
    canRedeem: !redeem, redeemedAt: redeem ? '2035-05-21T12:30:00.000Z' : null,
  };
  return {
    tags: ['Tickets'], operationId: action + 'Ticket', parameters: [eventId],
    summary: redeem ? 'Admit one attendee (admin)' : 'Check a ticket without admitting the attendee (admin)',
    description: [
      'Use the selected event ID and replace the example with the full scanned code.',
      `Check-in opens ${hoursBeforeStart} hours before the scheduled start and closes ${hoursAfterStart} hours after it.`,
      redeem ? 'Only a successful redemption admits the attendee.' : 'Early verification returns canRedeem=false.',
    ].join(' '),
    requestBody: body('TicketScan', { code: 'ET1:' + referenceExample + ':1:replace-this-with-the-scanned-code' }),
    responses: {
      ...admin, ...jsonErrors,
      200: result(redeem ? 'Ticket redeemed.' : 'Ticket checked. No entry recorded.', 'TicketCheck', { ticket: example }),
      400: error('Invalid event ID or scanned code.', 'Provide the full scanned ticket code.'),
      404: error('Ticket not found for this event.'),
      409: error('Cancelled, already used, closed or too early to redeem.', 'Ticket already redeemed.'),
      500: error('Could not process the ticket.'),
    },
  };
}
function filter(name: string, description: string, schema = text): API.ParameterObject {
  return { name, in: 'query', description, schema };
}
function listParameters(list: keyof typeof listSettings) {
  const { sortBy, order, columns } = listSettings[list];
  return [
    filter('page', 'Page number, starting at 1. Omit both page and limit to return all rows.', positiveInteger),
    filter('limit', 'Items per page. Defaults to ' + defaultLimit + ' when only page is supplied.',
      { ...positiveInteger, maximum: maxLimit }),
    filter('sortBy', 'Defaults to ' + sortBy + '.' + (list === 'bookings' ? ' Prices reflect the purchase.' : ''),
      { type: 'string', enum: Object.keys(columns) }),
    filter('order', 'Ties follow ID in the same direction. Defaults to ' + order + '.',
      { type: 'string', enum: ['asc', 'desc'] }),
  ];
}
const searchFilters = [
  filter('name', 'Case-insensitive substring of the event name.'),
  filter('venue', 'Case-insensitive substring of the venue.'),
  filter('category', 'Exact category, ignoring case.'),
  filter('fromDate', 'Inclusive start. Use YYYY-MM-DD (midnight UTC) or an ISO timestamp with time zone.'),
  filter('toDate', 'Inclusive end. Use YYYY-MM-DD (end of day UTC) or an ISO timestamp with time zone.'),
  filter('minPrice', 'Minimum ticket price in rupees, inclusive.', price),
  filter('maxPrice', 'Maximum ticket price in rupees, inclusive.', price),
];
const checkoutKey: API.ParameterObject = {
  name: 'Idempotency-Key', in: 'header', required: false,
  description: 'Choose a unique key per checkout. Reuse it only for the same buyer, event and quantity. Omitting it creates independent purchases.',
  schema: { type: 'string', pattern: '^[A-Za-z0-9._:-]{1,128}$' },
};

export const openapi: API.Document = {
  openapi: '3.0.3',
  info: {
    title: 'Event Ticket Booking API', version: '0.1.0',
    description: [
      'Register, then log in. Paste the token into **Authorize** under bearerAuth without the Bearer prefix. Access lasts up to 15 minutes.',
      'The browser sends the HttpOnly cookie automatically. After refresh, replace the bearer token in Authorize. Reusing an old cookie revokes the session.',
      '**Try it out** sends live requests to this server. Use a test account and test events.',
      'The API allows ' + limits.api + ' requests per IP per minute. Login, registration, refresh and checkout also have separate limits.',
      'Errors include a JSON error message and an X-Error-Code header. Malformed JSON returns 400 (INVALID_JSON).',
      'Confirmed purchases, cancellations and waitlist promotions queue an email for the buyer. Delivery happens after commit. Local previews are the default.',
    ].join('\n\n'),
  },
  servers: [{ url: '/' }],
  tags: [
    { name: 'Authentication' }, { name: 'Events' }, { name: 'Bookings' },
    { name: 'Waitlist', description: 'Automatic bookings for sold-out events. Groups are served in arrival order.' },
    { name: 'Tickets', description: 'Buyers download individual QR tickets. Admins verify and redeem them.' },
    { name: 'Administration', description: 'Requires an account promoted to admin.' }, { name: 'Health' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      refreshCookie: {
        type: 'apiKey', in: 'cookie', name: 'refreshToken',
        description: 'Managed by the browser after login. Leave this field empty.',
      },
    },
    schemas,
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/api/admin/analytics': {
      get: {
        tags: ['Administration'], operationId: 'getAnalytics', summary: 'View sales, occupancy and attendance',
        description: [
          'Includes past and upcoming events. Date filters apply to current event start times. Price filters use current event prices.',
          'Revenue uses confirmed purchases at their original prices. Rates are percentages, with zero for an empty denominator.',
          'Only the events table is paginated. The summary and top five sellers cover every match. Ties in popularity use ascending event ID.',
        ].join(' '),
        parameters: [...searchFilters, ...listParameters('analytics')],
        responses: {
          ...admin, 200: result('Current dashboard for the selected events.', 'Dashboard', dashboardExample),
          400: error('Invalid filter, range, page or sort option.', 'fromDate must be on or before toDate.'),
          422: error('Dashboard totals are too large to report accurately. Narrow the event filters.'),
        },
      },
    },
    '/api/health': {
      get: {
        tags: ['Health'], operationId: 'health', summary: 'Check database connectivity', security: [],
        responses: {
          ...serverErrors,
          200: { description: 'Healthy. Exempt from rate limits.', headers: requestHeaders, content: { 'application/json': { schema: ref('Health') } } },
        },
      },
    },
    '/api/auth/register': {
      post: {
        tags: ['Authentication'], operationId: 'register', summary: 'Register a user', security: [],
        description: 'The server assigns the user role. Omit role. Limit of ' + limits.register + ' attempts per IP per minute.',
        requestBody: body('Credentials', credentials),
        responses: {
          ...limited, ...jsonErrors, 201: result('Account created.', 'Registration'),
          400: error('Invalid credentials or a supplied role.', 'Roles are assigned by the server.'),
          409: error('This email is already registered.'),
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Authentication'], operationId: 'login', summary: 'Get a bearer token', security: [],
        description: 'Limit of ' + limits.login + ' attempts per IP per minute.',
        requestBody: body('Credentials', credentials),
        responses: {
          ...limited, ...jsonErrors, 200: sessionResult,
          400: invalidCredentials, 401: error('Invalid email or password.'), 403: originError,
        },
      },
    },
    '/api/auth/refresh': {
      post: {
        tags: ['Authentication'], operationId: 'refreshSession', summary: 'Rotate the refresh cookie and get a new access token',
        security: [{ refreshCookie: [] }],
        description: 'Call once at a time. Sessions last seven days from login. Limit of ' + limits.refresh + ' attempts per IP per minute.',
        responses: {
          ...limited, 200: sessionResult, 401: error('Invalid, expired or reused cookie.', 'Please sign in again.', cookieHeaders),
          403: originError,
        },
      },
    },
    '/api/auth/logout': {
      post: {
        tags: ['Authentication'], operationId: 'logout', summary: 'Log out of this session',
        security: [{ refreshCookie: [] }, { bearerAuth: [] }, {}],
        description: 'Revokes the session identified by the cookie, falling back to the bearer token. Safe to repeat.',
        responses: { ...limited, 204: loggedOut, 403: originError },
      },
    },
    '/api/auth/logout-all': {
      post: {
        tags: ['Authentication'], operationId: 'logoutAll', summary: 'Log out of all sessions for my account',
        responses: {
          ...signedIn, 204: loggedOut, 403: originError,
        },
      },
    },
    '/api/events': {
      get: {
        tags: ['Events'], operationId: 'listEvents', summary: 'List upcoming events',
        parameters: listParameters('events'),
        responses: { ...signedIn, 200: upcoming, 400: invalidList },
      },
      post: {
        tags: ['Administration'], operationId: 'createEvent', summary: 'Create an event',
        requestBody: body('NewEvent', eventExample),
        responses: {
          ...admin, ...jsonErrors, 201: result('Created event with its generated ID.', 'EventResult', { event: created }),
          400: error('Invalid or missing event fields.', 'name must be a non-empty string.'),
          409: error('This event code already exists.'),
        },
      },
    },
    '/api/events/search': {
      get: {
        tags: ['Events'], operationId: 'searchEvents', summary: 'Filter upcoming events',
        description: 'All supplied filters must match. Provide each at most once. Omit filters to list all upcoming events.',
        parameters: [...searchFilters, ...listParameters('events')],
        responses: {
          ...signedIn, 200: upcoming,
          400: error('Invalid or repeated filter, pagination or sorting parameter, or reversed range.', 'minPrice must be less than or equal to maxPrice.'),
        },
      },
    },
    '/api/events/{id}': {
      put: {
        tags: ['Administration'], operationId: 'updateEvent', summary: 'Edit event details',
        description: 'Omitted fields keep their values. Use add-seats to increase availability.',
        parameters: [eventId], requestBody: body('EventChanges', edit),
        responses: {
          ...eventAdmin, ...jsonErrors, 200: result('Updated event.', 'EventResult', { event: updated }),
          409: error('Duplicate event code or changed availability.', 'This event code already exists.'),
        },
      },
      delete: {
        tags: ['Administration'], operationId: 'deleteEvent', summary: 'Delete an event without booking history',
        parameters: [eventId],
        responses: {
          ...eventAdmin, 204: { description: 'Event deleted.', headers: rateHeaders },
          409: error('Events with booking history cannot be deleted.'),
        },
      },
    },
    '/api/events/{id}/add-seats': {
      post: {
        tags: ['Administration'], operationId: 'addSeats', summary: 'Increase available seats',
        parameters: [eventId], requestBody: body('SeatAddition', addition),
        responses: {
          ...eventAdmin, ...jsonErrors, 200: result('Event with remaining seats after waitlist allocation.', 'EventResult', { event: expanded }),
          400: error('Invalid event ID, seat increment or capacity.', 'seats must be a positive whole number.'),
        },
      },
    },
    '/api/events/{id}/book': {
      post: {
        tags: ['Bookings'], operationId: 'bookTickets', summary: 'Book tickets',
        description: 'Limit of ' + limits.booking + ' attempts per buyer per minute across events, including retries. Only a successful booking saves the key.',
        parameters: [eventId, checkoutKey], requestBody: body('TicketRequest', order),
        responses: {
          ...bookingWrite, ...jsonErrors,
          201: result('Confirmed booking and remaining availability.', 'BookingResult', purchase),
          200: result('Retry. The original price and ID are preserved. Status and availability are current.', 'BookingResult', purchase),
          400: error('Invalid ID, quantity, key or total.', 'tickets must be a positive whole number.'),
          404: error('Event not found.'),
          409: error('Event started, too few seats, waitlist priority or a conflicting key.', 'Not enough seats are available.'),
        },
      },
    },
    '/api/events/{id}/waitlist': {
      post: {
        tags: ['Waitlist'], operationId: 'joinWaitlist', summary: 'Join an upcoming event waitlist',
        description: [
          'Joining authorizes a confirmed booking at the price recorded on entry when the full group fits.',
          'The event must be sold out or have a waiting group. Only one entry per account per event.',
          'Request at most the total capacity, or one ticket for an event starting with zero capacity.',
          'Cancellations, extra seats and people leaving the queue can trigger fulfillment.',
        ].join(' '),
        parameters: [eventId], requestBody: body('TicketRequest', { tickets: 1 }),
        responses: {
          ...signedIn, ...jsonErrors,
          201: result('Joined the waitlist. Check GET /api/bookings/me after fulfillment.', 'WaitlistResult', { entry: queueEntry }),
          400: error('Invalid event ID, quantity or total.', 'tickets must be a positive whole number.'),
          404: error('Event not found.'),
          409: error('Event started, seats available, group too large, already queued or already booked.', 'You are already on this waitlist.'),
        },
      },
    },
    '/api/waitlist/me': {
      get: {
        tags: ['Waitlist'], operationId: 'listMyWaitlist', summary: 'Check my active waitlist positions',
        responses: {
          ...signedIn, 200: result('Pending entries in arrival order, excluding started events.', 'MyWaitlist', { entries: [queueEntry] }),
        },
      },
    },
    '/api/waitlist/{id}': {
      delete: {
        tags: ['Waitlist'], operationId: 'leaveWaitlist', summary: 'Withdraw my pending request',
        parameters: [id('Waitlist entry ID from GET /api/waitlist/me.')],
        responses: {
          ...signedIn, 204: { description: 'Removed the request and rechecked the queue.', headers: rateHeaders },
          400: error('Invalid waitlist entry ID.'),
          404: error('Missing, expired, fulfilled or owned by another account.', 'Waitlist entry not found.'),
        },
      },
    },
    '/api/bookings/me': {
      get: {
        tags: ['Bookings'], operationId: 'listMyBookings', summary: 'View my booking history',
        parameters: [
          filter('bookingReference', 'Exact reference, ignoring case. Example ' + referenceExample + '. Only your bookings can match.'),
          ...listParameters('bookings'),
        ],
        responses: {
          ...signedIn,
          400: error('Invalid or repeated booking reference, page, limit, sortBy or order.', 'Provide one bookingReference such as ' + referenceExample + '.'),
          200: result('Newest first by default, including past and cancelled bookings. Event details are current.', 'BookingHistory'),
        },
      },
    },
    '/api/bookings/{id}/tickets/{ticketNumber}/qr': {
      get: {
        tags: ['Tickets'], operationId: 'downloadTicket', summary: 'Download one of my QR tickets',
        description: 'Use the numeric booking ID and a ticket number from 1 through the quantity purchased. Keep the image private.',
        parameters: [
          id('Booking ID from GET /api/bookings/me.'),
          { name: 'ticketNumber', in: 'path', required: true, schema: positiveInteger },
        ],
        responses: {
          ...signedIn,
          200: {
            description: 'Scannable PNG for one attendee.', headers: rateHeaders,
            content: { 'image/png': { schema: { type: 'string', format: 'binary' } } },
          },
          400: error('Invalid booking ID or ticket number.', 'Invalid ticket number.'),
          404: error('Ticket not found.'),
          409: error('Booking cancelled, ticket already used or check-in closed.', 'Booking cancelled.'),
          500: error('Could not process the ticket.'),
        },
      },
    },
    '/api/events/{id}/tickets/verify': { post: checkIn('verify') },
    '/api/events/{id}/tickets/redeem': { post: checkIn('redeem') },
    '/api/bookings/{id}/cancel': {
      post: {
        tags: ['Bookings'], operationId: 'cancelBooking', summary: 'Cancel my booking before the event starts',
        parameters: [id('Booking ID from GET /api/bookings/me.')],
        responses: {
          ...bookingWrite, 200: result('Booking cancelled. Availability reflects waitlist fulfillment.', 'BookingResult', cancellation),
          400: error('Invalid booking ID.'), 404: error('Booking missing or owned by another user.', 'Booking not found.'),
          409: error('Already cancelled, ticket redeemed, event started or seats cannot be restored.', 'Booking already cancelled.'),
        },
      },
    },
  },
};
