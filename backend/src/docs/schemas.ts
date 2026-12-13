import type { OpenAPIV3 as API } from 'openapi-types';
import { referenceFormat } from '../booking-reference.js';
import { maxLimit } from '../pagination.js';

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

function collection(key: string, item: string): API.SchemaObject {
  return {
    type: 'object', required: [key],
    properties: { [key]: { type: 'array', items: ref(item) }, pagination: ref('Pagination') },
  };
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
export const referenceExample = 'BK-7K9M-P4RX-2W6H';
const booking = {
  id: { ...positiveInteger, example: 12 },
  bookingReference: {
    type: 'string' as const, readOnly: true, pattern: referenceFormat.source, example: referenceExample,
    description: 'Unique per booking. Preserved across checkout retries and cancellation.',
  },
  userId: { ...positiveInteger, example: 1 },
  eventId: { ...positiveInteger, example: 7 },
  tickets: { ...positiveInteger, example: 2 },
  ticketPrice: { ...price, example: 499.95 },
  totalPrice: { ...price, example: 999.90 },
  bookedAt: { ...utc, example: '2035-05-15T10:00:00.000Z' },
  status: { type: 'string' as const, enum: ['confirmed', 'cancelled'] },
};

const count: API.SchemaObject = { type: 'integer', minimum: 0 };
const rate: API.SchemaObject = { type: 'number', minimum: 0, maximum: 100 };
const analyticsMetrics = {
  confirmedBookings: count, cancelledBookings: count,
  ticketsSold: { ...count, description: 'Confirmed tickets, including free tickets.' },
  ticketsCancelled: count,
  revenue: { ...price, description: 'Confirmed booking value in INR at purchase prices.' },
  capacity: { ...count, description: 'Remaining seats plus confirmed tickets.' },
  seatsAvailable: count,
  occupancyRate: { ...rate, description: 'Percentage of capacity booked.' },
  cancellationRate: { ...rate, description: 'Percentage of bookings cancelled.' },
  checkedIn: { ...count, description: 'Individual QR tickets redeemed.' },
  attendanceRate: { ...rate, description: 'Percentage of confirmed tickets redeemed so far.' },
};
const eventIdentity = { eventId: booking.eventId, eventCode: eventDetails.eventCode, name: eventDetails.name };

export const schemas = {
  AnalyticsSummary: object({ totalEvents: count, upcomingEvents: count, ...analyticsMetrics }),
  PopularEvent: object({ ...eventIdentity, ticketsSold: positiveInteger }),
  EventAnalytics: object({
    ...eventIdentity, venue: text, category: text, startsAt: utc, ...analyticsMetrics,
  }),
  Dashboard: {
    type: 'object', required: ['generatedAt', 'currency', 'summary', 'popularEvents', 'events'],
    properties: {
      generatedAt: { type: 'string', format: 'date-time' }, currency: { type: 'string', enum: ['INR'] },
      summary: ref('AnalyticsSummary'),
      popularEvents: { type: 'array', maxItems: 5, items: ref('PopularEvent') },
      events: { type: 'array', items: ref('EventAnalytics') },
      pagination: ref('Pagination'),
    },
  },
  Health: object({ status: { type: 'string', enum: ['ok'] } }),
  Error: object({ error: { type: 'string' } }),
  Credentials: object({ email, password: { ...text, format: 'password', writeOnly: true } }),
  User: object({ id: positiveInteger, email, role: { type: 'string', enum: ['user', 'admin'] } }),
  Registration: object({ user: ref('User') }),
  Session: object({ token: { type: 'string', description: 'Session-bound JWT valid for up to 15 minutes.' }, user: ref('User') }),
  NewEvent: object(eventInput),
  EventChanges: {
    type: 'object', minProperties: 1, properties: eventInput,
    description: 'Include at least one event field. If supplied, seatsAvailable must equal current availability.',
  },
  Event: {
    type: 'object', required: ['id', ...Object.keys(eventInput)],
    properties: {
      id: { ...positiveInteger, example: 7 }, ...eventInput, startsAt: utc,
      waitlistOnly: {
        type: 'boolean', readOnly: true,
        description: 'Present and true in listings while the queue has priority over direct purchases.',
      },
    },
  },
  EventResult: object({ event: ref('Event') }),
  Pagination: {
    ...object({
      page: positiveInteger, limit: { ...positiveInteger, maximum: maxLimit },
      total: { type: 'integer', minimum: 0, description: 'Matching records across all pages.' },
      totalPages: { type: 'integer', minimum: 0, description: 'Zero when there are no matches.' },
    }),
    description: 'Included when page or limit is supplied. An out-of-range page has an empty list.',
    example: { page: 1, limit: 10, total: 1, totalPages: 1 },
  },
  EventList: collection('events', 'Event'),
  SeatAddition: object({ seats: positiveInteger }),
  TicketRequest: object({ tickets: positiveInteger }),
  WaitlistEntry: object({
    id: positiveInteger, eventId: positiveInteger, eventCode: text, name: text, startsAt: utc,
    tickets: positiveInteger, ticketPrice: price, joinedAt: utc,
    position: { ...positiveInteger, description: 'Current position in this event queue, counting groups from one.' },
  }),
  WaitlistResult: object({ entry: ref('WaitlistEntry') }),
  MyWaitlist: object({ entries: { type: 'array', items: ref('WaitlistEntry') } }),
  Booking: object(booking),
  BookingResult: object({ booking: ref('Booking'), seatsAvailable: { ...seats, example: 58 } }),
  HistoryEntry: object({
    ...booking, event: object(eventDetails), canCancel: { type: 'boolean' },
    redeemedTickets: {
      type: 'array', items: positiveInteger, example: [],
      description: 'Ticket numbers already admitted, in ascending order. Any admission prevents cancellation.',
    },
  }),
  BookingHistory: collection('bookings', 'HistoryEntry'),
  TicketScan: object({ code: { type: 'string', description: 'Full text decoded from one ticket QR image.' } }),
  TicketCheck: object({
    ticket: object({
      bookingReference: booking.bookingReference, eventId: booking.eventId,
      ticketNumber: positiveInteger, tickets: booking.tickets,
      canRedeem: { type: 'boolean' }, redeemedAt: { type: 'string', format: 'date-time', nullable: true },
    }),
  }),
} satisfies Record<string, API.SchemaObject>;
