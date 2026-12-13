import type { OpenAPIV3 as API } from 'openapi-types';

export const ref = (name: string) => ({ $ref: '#/components/schemas/' + name });
export const positiveInteger: API.SchemaObject = {
  type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER,
};
export const price: API.SchemaObject = {
  type: 'number', minimum: 0, multipleOf: 0.01, description: 'Rupees, up to two decimal places.',
};
export const text: API.SchemaObject = { type: 'string', pattern: '\\S' };
const seats = { ...positiveInteger, minimum: 0, example: 50 };
const utc: API.SchemaObject = { type: 'string', format: 'date-time', example: '2035-05-21T13:00:00.000Z' };
const email: API.SchemaObject = { type: 'string', format: 'email', example: 'demo@example.com' };

function object(properties: NonNullable<API.SchemaObject['properties']>): API.SchemaObject {
  return { type: 'object', required: Object.keys(properties), properties };
}

export const credentials = { email: email.example, password: 'ExamplePassword123!' };
export const eventExample = {
  eventCode: 'PUN-001', name: 'Acoustic Evening', venue: 'Pune Amphitheatre', category: 'concert',
  startsAt: '2035-05-21T18:30:00+05:30', ticketPrice: 499.95, seatsAvailable: 50,
};

const eventDetails = {
  eventCode: { ...text, example: eventExample.eventCode, description: 'Unique after trimming and uppercasing.' },
  name: { ...text, example: eventExample.name },
  venue: { ...text, example: eventExample.venue },
  category: { ...text, example: eventExample.category },
  startsAt: utc,
};
const eventInput = {
  ...eventDetails,
  startsAt: { type: 'string' as const, example: eventExample.startsAt, description: 'ISO date and time with Z or an explicit UTC offset.' },
  ticketPrice: { ...price, example: 499.95 },
  seatsAvailable: seats,
};
const booking = {
  id: { ...positiveInteger, example: 12 },
  userId: { ...positiveInteger, example: 1 },
  eventId: { ...positiveInteger, example: 7 },
  tickets: { ...positiveInteger, example: 2 },
  ticketPrice: { ...price, example: 499.95 },
  totalPrice: { ...price, example: 999.90 },
  bookedAt: { ...utc, example: '2035-05-15T10:00:00.000Z' },
  status: { type: 'string' as const, enum: ['confirmed', 'cancelled'] },
};

export const schemas = {
  Health: object({ status: { type: 'string', enum: ['ok'] } }),
  Error: object({ error: { type: 'string' } }),
  Credentials: object({ email, password: { ...text, format: 'password', writeOnly: true } }),
  User: object({ id: positiveInteger, email, role: { type: 'string', enum: ['user', 'admin'] } }),
  Registration: object({ user: ref('User') }),
  Session: object({ token: { type: 'string', description: 'Signed JWT valid for one hour.' }, user: ref('User') }),
  NewEvent: object(eventInput),
  EventChanges: {
    type: 'object', minProperties: 1, properties: eventInput,
    description: 'Include at least one event field. If supplied, seatsAvailable must equal current availability.',
  },
  Event: object({ id: { ...positiveInteger, example: 7 }, ...eventInput, startsAt: utc }),
  EventResult: object({ event: ref('Event') }),
  EventList: object({ events: { type: 'array', items: ref('Event') } }),
  SeatAddition: object({ seats: positiveInteger }),
  TicketRequest: object({ tickets: positiveInteger }),
  Booking: object(booking),
  BookingResult: object({ booking: ref('Booking'), seatsAvailable: { ...seats, example: 48 } }),
  HistoryEntry: object({ ...booking, event: object(eventDetails), canCancel: { type: 'boolean' } }),
  BookingHistory: object({ bookings: { type: 'array', items: ref('HistoryEntry') } }),
} satisfies Record<string, API.SchemaObject>;
