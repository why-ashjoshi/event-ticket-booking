import { createApp } from './app.js';
import { openDatabase } from './database.js';
import { createDelivery } from './email/delivery.js';
import { startEmailWorker } from './email/worker.js';
import { createLogger } from './logging.js';

const log = createLogger();
const delivery = createDelivery();
const port = Number(process.env.PORT ?? 3000);
const db = openDatabase();
let stopWorker: ReturnType<typeof startEmailWorker> | undefined;
const server = createApp(db, log).listen(port, () => {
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
