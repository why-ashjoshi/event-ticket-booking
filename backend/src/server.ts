import { createApp } from './app.js';
import { accessSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { bootstrapAdminFromEnv } from './bootstrap-admin.js';
import { openDatabase } from './database.js';
import { createDelivery } from './email/delivery.js';
import { startEmailWorker } from './email/worker.js';
import { createLogger } from './logging.js';

const log = createLogger();
const delivery = createDelivery();
const port = Number(process.env.PORT ?? 3000);
const frontendDir = process.argv.includes('--with-frontend')
  ? fileURLToPath(new URL('../../frontend/dist/', import.meta.url)) : undefined;
if (frontendDir) accessSync(join(frontendDir, 'index.html'));
const db = openDatabase(process.env.DATABASE_PATH, {
  // Existing Render services can deploy code before the Blueprint env change syncs.
  seedDemoEvents: (process.env.SEED_DEMO_EVENTS ?? process.env.RENDER) === 'true',
});
await bootstrapAdminFromEnv(db);
let stopWorker: ReturnType<typeof startEmailWorker> | undefined;
const server = createApp(db, log, frontendDir).listen(port, () => {
  stopWorker = startEmailWorker(db, delivery, log);
  const address = server.address();
  if (address && typeof address === 'object') {
    log({ level: 'info', event: 'server.started', port: address.port });
  }
});

function shutdown() {
  server.close(async () => {
    await stopWorker?.();
    db.close();
    log({ level: 'info', event: 'server.stopped' });
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
