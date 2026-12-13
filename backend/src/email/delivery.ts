import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createTransport } from 'nodemailer';
import { emailMode } from './outbox.js';
import type { EmailMessage } from './template.js';

export interface Delivery {
  mode: 'smtp' | 'preview';
  send(message: EmailMessage): Promise<void>;
}

// Accept a single mailbox, never a display name, address list or extra header.
export function singleMailbox(value: string) {
  return !/[\u0000-\u001f\u007f,;:<>()"\\\[\]]/.test(value) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function preview(directory: string): Delivery {
  const transport = createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  return {
    mode: 'preview',
    async send(message) {
      const result = await transport.sendMail({ from: 'tickets@example.test', ...message });
      if (!Buffer.isBuffer(result.message)) throw new Error('Expected a buffered message.');
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const temp = join(directory, randomUUID() + '.tmp');
      const filename = join(directory, createHash('sha256').update(message.messageId).digest('hex') + '.eml');
      try {
        await writeFile(temp, result.message, { flag: 'wx', mode: 0o600 });
        await rename(temp, filename);
      } finally {
        await rm(temp, { force: true });
      }
    },
  };
}

export function createDelivery(env: NodeJS.ProcessEnv = process.env): Delivery {
  if (emailMode(env) === 'preview') return preview(env.EMAIL_PREVIEW_DIR || 'data/mail');
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASS: pass, EMAIL_FROM: from } = env;
  if (!host?.trim() || !user?.trim() || !pass) throw new Error('Set SMTP_HOST, SMTP_USER and SMTP_PASS for SMTP.');
  if (!from || !singleMailbox(from)) throw new Error('Set EMAIL_FROM to one sender address.');
  const port = Number(env.SMTP_PORT ?? 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SMTP_PORT.');
  const transport = createTransport({
    host, port, auth: { user, pass }, secure: port === 465, requireTLS: port !== 465,
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  return {
    mode: 'smtp',
    async send(message) {
      await transport.sendMail({ ...message, from, to: { name: '', address: message.to } });
    },
  };
}
