import type { DatabaseSync } from 'node:sqlite';
import { validateEvent } from './event-input.js';

const catalogue = [
  { eventCode: 'DEMO-NEON', name: 'Neon Nights Live', venue: 'Pune Arena', category: 'Music',
    days: 3, time: '19:30', ticketPrice: 749.50, seatsAvailable: 48 },
  { eventCode: 'DEMO-LAUGH', name: 'Comedy Club Unplugged', venue: 'The Loft, Mumbai', category: 'Comedy',
    days: 6, time: '20:00', ticketPrice: 399, seatsAvailable: 5 },
  { eventCode: 'DEMO-JAM', name: 'Indie Game Jam', venue: 'Bengaluru Tech Park', category: 'Technology',
    days: 10, time: '10:00', ticketPrice: 0, seatsAvailable: 70 },
  { eventCode: 'DEMO-COURT', name: 'City Street League', venue: 'Central Court, Pune', category: 'Sports',
    days: 14, time: '17:00', ticketPrice: 200, seatsAvailable: 0 },
  { eventCode: 'DEMO-ART', name: 'Canvas & Coffee', venue: 'Studio 9, Pune', category: 'Art',
    days: 21, time: '11:00', ticketPrice: 599, seatsAvailable: 14 },
  { eventCode: 'DEMO-STAGE', name: 'Midnight at the Museum', venue: 'Riverfront Theatre, Ahmedabad', category: 'Theatre',
    days: 30, time: '19:00', ticketPrice: 899, seatsAvailable: 80 },
];

// Run inside the initial schema transaction so the entire catalogue appears together.
export function seedDemoEvents(db: DatabaseSync) {
  const insert = db.prepare(`
    INSERT INTO events (event_code, name, venue, category, starts_at_ms, price_paise, seats_available)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  // All venues are in India. Compute calendar dates in IST even on a UTC host.
  const nowInIndia = Date.now() + 330 * 60_000;
  for (const entry of catalogue) {
    const date = new Date(nowInIndia + entry.days * 86_400_000).toISOString().slice(0, 10);
    const event = validateEvent({ ...entry, startsAt: date + 'T' + entry.time + ':00+05:30' });
    if (event.error !== undefined) throw new Error(entry.eventCode + ': ' + event.error);
    insert.run(event.eventCode, event.name, event.venue, event.category,
      event.startsAt, event.paise, event.seatsAvailable);
  }
}
