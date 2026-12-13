import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

export const defaultLimit = 10;
export const maxLimit = 100;
export const sortColumns = {
  events: { startsAt: 'starts_at_ms', ticketPrice: 'price_paise' },
  bookings: {
    bookedAt: 'booked_at_ms', startsAt: 'starts_at_ms',
    ticketPrice: 'ticket_price_paise', totalPrice: 'total_price_paise',
  },
};

export type ListOptions = {
  orderBy: string;
  page?: { page: number; limit: number; offset: number };
};

function positiveInteger(raw: unknown) {
  if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)) return;
  const value = Number(raw);
  if (Number.isSafeInteger(value)) return value;
}

export function parseListOptions(query: Record<string, unknown>, list: keyof typeof sortColumns):
  { options: ListOptions } | { error: string } {
  const columns: Record<string, string> = sortColumns[list];
  const { sortBy = list === 'events' ? 'startsAt' : 'bookedAt', order = list === 'events' ? 'asc' : 'desc' } = query;
  if (typeof sortBy !== 'string' || !Object.hasOwn(columns, sortBy)) {
    return { error: 'sortBy must be one of ' + Object.keys(columns).join(', ') + '.' };
  }
  if (order !== 'asc' && order !== 'desc') return { error: 'order must be asc or desc.' };

  // Only server-defined identifiers and directions enter the SQL ordering clause.
  const direction = order === 'asc' ? 'ASC' : 'DESC';
  const orderBy = `${columns[sortBy]} ${direction}, ${list}.id ${direction}`;
  if (query.page === undefined && query.limit === undefined) return { options: { orderBy } };

  const page = query.page === undefined ? 1 : positiveInteger(query.page);
  const limit = query.limit === undefined ? defaultLimit : positiveInteger(query.limit);
  if (!page) return { error: 'page must be a positive whole number.' };
  if (!limit || limit > maxLimit) return { error: `limit must be a whole number from 1 to ${maxLimit}.` };
  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset)) return { error: 'page is too large for this limit.' };
  return { options: { orderBy, page: { page, limit, offset } } };
}

type ListQuery = {
  fields: string;
  source: string;
  bindings: Record<string, SQLInputValue>;
};

export function readList(db: DatabaseSync, options: ListOptions, { fields, source, bindings }: ListQuery) {
  const select = `SELECT ${fields} ${source} ORDER BY ${options.orderBy}`;
  if (!options.page) return { rows: db.prepare(select).all(bindings) };

  // Use the same snapshot and predicates for the page and its total, even past the last page.
  const { page, limit, offset } = options.page;
  db.exec('BEGIN');
  try {
    const count = db.prepare(`SELECT COUNT(*) AS total ${source}`).get(bindings);
    const total = Number(count!.total);
    const rows = db.prepare(select + ' LIMIT :limit OFFSET :offset').all({ ...bindings, limit, offset });
    db.exec('COMMIT');
    return { rows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}
