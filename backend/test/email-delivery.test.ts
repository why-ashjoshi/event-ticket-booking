import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, writeTransaction } from '../src/database.js';
import { createDelivery, type Delivery } from '../src/email/delivery.js';
import { queueEmail, type EmailKind } from '../src/email/outbox.js';
import { deliverNext } from '../src/email/worker.js';

describe('Email delivery', () => {
  let directory: string;
  let filename: string;
  let db: ReturnType<typeof openDatabase>;
  const log = vi.fn();
  const send = vi.fn<Delivery['send']>();
  const delivery: Delivery = { mode: 'smtp', send };
  const queue = (kind: EmailKind) => writeTransaction(db, () => queueEmail(db, 1, kind, Date.now()));
  const processOne = () => deliverNext(db, delivery, log);
  const state = () => db.prepare('SELECT * FROM email_outbox ORDER BY id LIMIT 1').get()!;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-05-20T12:00:00Z'));
    vi.stubEnv('EMAIL_MODE', 'smtp');
    log.mockReset();
    send.mockReset().mockResolvedValue(undefined);
    directory = mkdtempSync(join(tmpdir(), 'booking-mail-'));
    filename = join(directory, 'test.sqlite');
    db = openDatabase(filename);
    db.exec(`
      INSERT INTO users VALUES (1, 'member@example.com', 'unused', 'user');
      INSERT INTO events VALUES (1, 'SHOW', 'Jazz & <b>Blues</b>', 'Hall <script>x</script>', 'music', 4102444800000, 12550, 1);
      INSERT INTO bookings (id, user_id, event_id, tickets, ticket_price_paise, booked_at_ms, booking_reference)
        VALUES (1, 1, 1, 2, 12550, 1900000000000, 'BK-7K9M-P4RX-2W6H');
    `);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    if (db.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it.each([
    ['confirmation', 'Booking confirmed'], ['cancellation', 'Booking cancelled'], ['promotion', 'Waitlist booking confirmed'],
  ] as const)('renders an escaped HTML and plain-text %s with the original reference', async (kind, title) => {
    queue(kind);
    expect(await processOne()).toBe(true);
    expect(await processOne()).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    const [message] = send.mock.calls[0];
    expect(message.to).toBe('member@example.com');
    expect(message.subject).toContain(title);
    for (const content of [message.text, message.html]) {
      expect(content).toContain('BK-7K9M-P4RX-2W6H');
      expect(content).toContain('INR 251.00');
      expect(content).toContain('2100-01-01 00:00 UTC');
    }
    expect(message.html).toContain('Jazz &amp; &lt;b&gt;Blues&lt;/b&gt;');
    expect(message.html).not.toContain('<script>');
    expect(message.text).toContain('Jazz & <b>Blues</b>');
    expect(state()).toMatchObject({ status: 'sent', attempts: 1, payload: null });
  });

  it('keeps local previews out of SMTP even after changing configuration', async () => {
    vi.stubEnv('EMAIL_MODE', undefined);
    queue('confirmation');
    expect(await processOne()).toBe(false);
    const inbox = join(directory, 'previews');
    const preview = createDelivery({ EMAIL_PREVIEW_DIR: inbox });
    await deliverNext(db, preview, log);
    const files = readdirSync(inbox);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/\.eml$/);
    const mime = readFileSync(join(inbox, files[0]), 'utf8');
    expect(mime).toContain('To: member@example.com');
    expect(mime).toContain('multipart/alternative');
    expect(mime).toContain('text/plain');
    expect(mime).toContain('text/html');
    expect(state().status).toBe('previewed');
    expect(send).not.toHaveBeenCalled();
  });

  it('survives restart, uses a stable message ID and keeps a cancellation behind its confirmation', async () => {
    queue('confirmation');
    queue('cancellation');
    send.mockRejectedValueOnce(new Error('secret SMTP password and member@example.com'));
    await processOne();
    expect(state()).toMatchObject({ attempts: 1, status: 'pending', available_at_ms: Date.now() + 60_000 });
    db.close();
    db = openDatabase(filename);
    vi.setSystemTime(Date.now() + 59_999);
    expect(await processOne()).toBe(false);
    vi.setSystemTime(Date.now() + 1);
    await processOne();
    await processOne();
    expect(send).toHaveBeenCalledTimes(3);
    const [first, retry, cancelled] = send.mock.calls.map(([message]) => message);
    expect(first.messageId).toBeTruthy();
    expect(retry.messageId).toBe(first.messageId);
    expect(cancelled.messageId).not.toBe(first.messageId);
    expect(cancelled.subject).toContain('cancelled');
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|example.com|BK-|private|password/i);
  });

  it('backs off exponentially and stops after five failed attempts', async () => {
    queue('promotion');
    send.mockRejectedValue(new Error('offline'));
    for (const minutes of [1, 2, 4, 8]) {
      await processOne();
      expect(state().available_at_ms).toBe(Date.now() + minutes * 60_000);
      vi.setSystemTime(Date.now() + minutes * 60_000);
    }
    await processOne();
    vi.setSystemTime(Date.now() + 86_400_000);
    expect(await processOne()).toBe(false);
    expect(send).toHaveBeenCalledTimes(5);
    expect(state()).toMatchObject({ attempts: 5, status: 'failed' });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', event: 'email.failed' }));
  });

  it('excludes another worker while sending and recovers abandoned claims without a stale acknowledgment', async () => {
    queue('confirmation');
    const other = openDatabase(filename);
    let reject!: (reason: Error) => void;
    send.mockReturnValueOnce(new Promise<void>((_resolve, fail) => { reject = fail; }));
    const first = processOne();
    try {
      expect(state().status).toBe('sending');
      expect(db.isTransaction).toBe(false);
      expect(await deliverNext(other, delivery, log)).toBe(false);
      vi.setSystemTime(Date.now() + 301_000);
      expect(await deliverNext(other, delivery, log)).toBe(true);
      expect(state()).toMatchObject({ status: 'sent', attempts: 2 });
    } finally {
      reject(new Error('late failure'));
      await first;
      other.close();
    }
    expect(state()).toMatchObject({ status: 'sent', attempts: 2 });
  });

  it('rejects unsafe recipient lists before calling a transport', async () => {
    db.exec("UPDATE users SET email = 'copy,member@example.com'");
    queue('confirmation');
    await processOne();
    expect(send).not.toHaveBeenCalled();
    expect(state().status).toBe('failed');
  });

  it('closes an abandoned final attempt without counting or sending a sixth one', async () => {
    queue('confirmation');
    db.prepare("UPDATE email_outbox SET status = 'sending', attempts = 5, available_at_ms = ?").run(Date.now());
    expect(await processOne()).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ attempts: 5, status: 'failed', completed_at_ms: Date.now() });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'email.failed', attempt: 5 }));
  });

  it('validates mail settings without connecting to a provider', () => {
    expect(() => createDelivery({ EMAIL_MODE: 'unknown' })).toThrow(/EMAIL_MODE/);
    expect(() => createDelivery({ EMAIL_MODE: 'smtp' })).toThrow(/SMTP/);
    const config = { EMAIL_MODE: 'smtp', EMAIL_FROM: 'mail@example.com', SMTP_HOST: 'smtp.example.com',
      SMTP_USER: 'user', SMTP_PASS: 'secret' };
    expect(() => createDelivery({ ...config, SMTP_PORT: 'invalid' })).toThrow(/SMTP_PORT/);
    expect(() => createDelivery({ ...config, EMAIL_FROM: 'a@example.com,b@example.com' })).toThrow(/EMAIL_FROM/);
    expect(createDelivery(config).mode).toBe('smtp');
  });
});
