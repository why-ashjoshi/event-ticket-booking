import type { EmailKind } from './outbox.js';

interface Snapshot {
  recipient: string;
  reference: string;
  eventName: string;
  venue: string;
  startsAt: string;
  tickets: number;
  totalPaise: number;
}

const notices = {
  confirmation: ['Booking confirmed', 'Your tickets are ready. Sign in to My Bookings to view your QR tickets.'],
  cancellation: ['Booking cancelled', 'Your booking was cancelled. The QR tickets for this booking are no longer valid.'],
  promotion: ['Waitlist booking confirmed', 'Seats opened up and your group is confirmed. Find your QR tickets in My Bookings.'],
};

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function renderEmail(kind: EmailKind, key: string, data: Snapshot) {
  const [title, intro] = notices[kind];
  const amount = (BigInt(data.totalPaise) / 100n).toString() + '.' + String(data.totalPaise % 100).padStart(2, '0');
  const rows = [
    ['Event', data.eventName],
    ['Venue', data.venue],
    ['Starts', data.startsAt.slice(0, 16).replace('T', ' ') + ' UTC'],
    ['Tickets', String(data.tickets)],
    [kind === 'cancellation' ? 'Original total' : 'Booking total', 'INR ' + amount],
    ['Reference', data.reference],
  ];
  const text = [title, '', intro, '', ...rows.map(([label, value]) => label + ': ' + value)].join('\n');
  const details = rows.map(([label, value]) => `
    <tr><th align="left" style="padding:10px 12px;color:#485666">${label}</th>
    <td style="padding:10px 12px;overflow-wrap:anywhere">${escapeHtml(value)}</td></tr>`).join('');
  const html = `<!doctype html>
    <html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>
    <body style="margin:0;background:#eef3f5;color:#182839;font:16px/1.55 Arial,sans-serif">
      <div style="max-width:540px;margin:24px auto;padding:28px;background:#ffffff;border-top:5px solid #00796b">
        <p style="color:#00695c;font-size:12px;letter-spacing:2px">EVENT TICKETS</p>
        <h1 style="font-size:25px;margin:12px 0">${title}</h1>
        <p>${intro}</p>
        <table style="width:100%;background:#f4f8fa;border-collapse:collapse">${details}</table>
      </div>
    </body></html>`;
  return {
    to: data.recipient, subject: title + ' | ' + data.reference, text, html,
    messageId: '<' + key + '@event-ticket-booking.local>',
  };
}

export type EmailMessage = ReturnType<typeof renderEmail>;
