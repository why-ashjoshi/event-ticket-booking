import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

const priority = { info: 0, warn: 1, error: 2, silent: 3 };
type Level = Exclude<keyof typeof priority, 'silent'>;
type Entry =
  | { event: 'server.started'; port: number; level: 'info' }
  | { event: 'server.stopped'; level: 'info' }
  | { event: 'email.worker_error'; level: 'error' }
  | {
      event: 'email.sent' | 'email.previewed' | 'email.retry' | 'email.failed';
      level: Level;
      jobId: number;
      attempt: number;
    }
  | {
      event: 'http.request' | 'http.aborted';
      level: Level;
      requestId: string;
      method: string;
      route: string | null;
      status: number | null;
      durationMs: number;
      errorCode?: string;
    };

export function createLogger() {
  const level = process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info');
  if (!Object.hasOwn(priority, level)) {
    throw new Error('LOG_LEVEL must be info, warn, error or silent.');
  }
  const threshold = priority[level as keyof typeof priority];
  return (entry: Entry) => {
    if (priority[entry.level] < threshold) return;
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), ...entry }));
  };
}

function severity(status: number | null): Level {
  if (status === null) return 'warn';
  if (status >= 500) return 'error';
  return status >= 400 ? 'warn' : 'info';
}

export function requestLogging(log: ReturnType<typeof createLogger>): RequestHandler {
  return (request, response, next) => {
    const requestId = randomUUID();
    const start = performance.now();
    response.set('X-Request-Id', requestId);

    // A response closes once, after a normal finish or a premature disconnect.
    response.once('close', () => {
      const status = response.writableFinished ? response.statusCode : null;
      const errorCode = response.getHeader('X-Error-Code');
      // Only include server-defined route templates. Early rejections have no route.
      const path = request.route?.path;
      const prefix = response.locals.routePrefix ?? '';
      const route = typeof path === 'string' ? prefix + (path === '/' ? '' : path) : null;
      log({
        event: status === null ? 'http.aborted' : 'http.request',
        level: severity(status),
        requestId, method: request.method, route, status,
        durationMs: Math.round((performance.now() - start) * 100) / 100,
        errorCode: typeof errorCode === 'string' ? errorCode : undefined,
      });
    });
    next();
  };
}
