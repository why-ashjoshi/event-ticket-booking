function parseStart(value: unknown): number | undefined {
  if (typeof value !== 'string') return;
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return;

  // Date.parse can roll a date such as February 30 into the next month.
  const day = new Date(match[1]);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== match[1]) return;
  const start = new Date(value);
  const year = start.getUTCFullYear();
  if (year >= 0 && year <= 9999) return start.getTime();
}

function toPaise(price: unknown): number | undefined {
  if (typeof price !== 'number') return;
  // Check the round trip so fractions of a paise cannot be silently rounded.
  const paise = Math.round(price * 100);
  if (Number.isSafeInteger(paise) && paise >= 0 && paise / 100 === price) return paise;
}

export function validateEvent(body: Record<string, unknown>) {
  const { eventCode, name, venue, category, ticketPrice, seatsAvailable } = body;
  const text = { eventCode, name, venue, category };
  for (const [field, value] of Object.entries(text)) {
    if (typeof value !== 'string' || !value.trim()) {
      return { error: `${field} must be a non-empty string.` };
    }
  }
  const startsAt = parseStart(body.startsAt);
  if (startsAt === undefined) {
    return { error: 'startsAt must be an ISO date and time with a time zone.' };
  }

  const paise = toPaise(ticketPrice);
  if (paise === undefined) {
    return { error: 'ticketPrice must be non-negative with up to two decimal places.' };
  }
  if (typeof seatsAvailable !== 'number' || !Number.isSafeInteger(seatsAvailable) || seatsAvailable < 0) {
    return { error: 'seatsAvailable must be a non-negative integer.' };
  }
  return {
    eventCode: String(eventCode).trim().toUpperCase(),
    name: String(name).trim(),
    venue: String(venue).trim(),
    category: String(category).trim(),
    startsAt, paise, seatsAvailable,
  };
}

export type EventFilters = {
  name: string | null;
  venue: string | null;
  category: string | null;
  fromDate: number | null;
  toDate: number | null;
  minPrice: number | null;
  maxPrice: number | null;
};

export const noFilters: EventFilters = {
  name: null, venue: null, category: null,
  fromDate: null, toDate: null, minPrice: null, maxPrice: null,
};

function dateBoundary(value: string, field: 'fromDate' | 'toDate') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return parseStart(value);
  const time = field === 'fromDate' ? 'T00:00:00.000Z' : 'T23:59:59.999Z';
  return parseStart(value + time);
}

export function parseFilters(query: Record<string, unknown>) {
  const filters = { ...noFilters };
  for (const field of Object.keys(noFilters) as (keyof EventFilters)[]) {
    const raw = query[field];
    if (raw === undefined) continue;
    if (typeof raw !== 'string' || !raw.trim()) {
      return { error: `Provide a single non-empty ${field}.` };
    }
    const value = raw.trim();
    if (field === 'fromDate' || field === 'toDate') {
      const date = dateBoundary(value, field);
      if (date === undefined) {
        return { error: `${field} must be a calendar date or an ISO timestamp with a time zone.` };
      }
      filters[field] = date;
    } else if (field === 'minPrice' || field === 'maxPrice') {
      const paise = /^\d+(\.\d{1,2})?$/.test(value) ? toPaise(Number(value)) : undefined;
      if (paise === undefined) {
        return { error: `${field} must be a non-negative price with up to two decimal places.` };
      }
      filters[field] = paise;
    } else {
      filters[field] = value.toLowerCase();
    }
  }
  const { fromDate, toDate, minPrice, maxPrice } = filters;
  if (fromDate !== null && toDate !== null && fromDate > toDate) {
    return { error: 'fromDate must be on or before toDate.' };
  }
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    return { error: 'minPrice must be less than or equal to maxPrice.' };
  }
  return { filters };
}
