import type { DatabaseSync } from 'node:sqlite';
import type { createLogger } from '../logging.js';
import { singleMailbox, type Delivery } from './delivery.js';
import type { EmailKind } from './outbox.js';
import { renderEmail } from './template.js';

type Logger = ReturnType<typeof createLogger>;
const maxAttempts = 5;
const leaseMs = 5 * 60_000;

function claim(db: DatabaseSync, mode: Delivery['mode'], now: number) {
  // An idle poll needs no writer lock. Keep later notices for the same booking in order.
  const candidate = db.prepare(`
    SELECT id, attempts FROM email_outbox AS job
    WHERE mode = ? AND status IN ('pending', 'sending') AND available_at_ms <= ?
      AND NOT EXISTS (
        SELECT 1 FROM email_outbox AS earlier
        WHERE earlier.booking_id = job.booking_id AND earlier.mode = job.mode
          AND earlier.id < job.id AND earlier.status IN ('pending', 'sending')
      )
    ORDER BY available_at_ms, id LIMIT 1
  `).get(mode, now);
  if (!candidate) return;
  if (Number(candidate.attempts) >= maxAttempts) {
    // A crash on the final send leaves its outcome unknown. Close the lease without resending.
    return db.prepare(`
      UPDATE email_outbox SET status = 'failed', completed_at_ms = ?
      WHERE id = ? AND status = 'sending' AND attempts = ? AND available_at_ms <= ?
      RETURNING id, attempts, status
    `).get(now, candidate.id, candidate.attempts, now);
  }
  // Only one worker can advance this attempt. An expired lease is reclaimable after a crash.
  return db.prepare(`
    UPDATE email_outbox SET status = 'sending', attempts = attempts + 1, available_at_ms = ?
    WHERE id = ? AND attempts = ? AND status IN ('pending', 'sending') AND available_at_ms <= ?
    RETURNING id, attempts, status, kind, message_key, payload
  `).get(now + leaseMs, candidate.id, candidate.attempts, now);
}

export async function deliverNext(db: DatabaseSync, delivery: Delivery, log: Logger): Promise<boolean> {
  const job = claim(db, delivery.mode, Date.now());
  if (!job) return false;
  const jobId = Number(job.id);
  const attempt = Number(job.attempts);
  if (job.status === 'failed') {
    log({ level: 'error', event: 'email.failed', jobId, attempt });
    return true;
  }
  let status: 'sent' | 'previewed' | 'pending' | 'failed' = 'failed';
  try {
    const mail = renderEmail(job.kind as EmailKind, String(job.message_key), JSON.parse(String(job.payload)));
    if (singleMailbox(mail.to)) {
      await delivery.send(mail);
      status = delivery.mode === 'smtp' ? 'sent' : 'previewed';
    }
  } catch {
    // SMTP errors can contain credentials, addresses or message text.
    if (attempt < maxAttempts) status = 'pending';
  }
  const now = Date.now();
  const retry = status === 'pending';
  const due = retry ? now + 60_000 * 2 ** (attempt - 1) : now;
  const result = db.prepare(`
    UPDATE email_outbox SET status = ?, available_at_ms = ?, completed_at_ms = ?,
      payload = CASE WHEN ? IN ('sent', 'previewed') THEN NULL ELSE payload END
    WHERE id = ? AND attempts = ? AND status = 'sending'
  `).run(status, due, retry ? null : now, status, jobId, attempt);
  if (result.changes) {
    log({
      level: status === 'failed' ? 'error' : retry ? 'warn' : 'info',
      event: status === 'pending' ? 'email.retry' : `email.${status}`, jobId, attempt,
    });
  }
  return true;
}

export function startEmailWorker(db: DatabaseSync, delivery: Delivery, log: Logger) {
  let stopped = false;
  let timer: NodeJS.Timeout;
  async function poll() {
    try {
      while (!stopped && await deliverNext(db, delivery, log)) {
        // Drain ready messages sequentially without holding a transaction across network I/O.
      }
    } catch {
      log({ level: 'error', event: 'email.worker_error' });
    }
    if (!stopped) timer = setTimeout(() => { running = poll(); }, 1000);
  }
  let running = poll();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}
