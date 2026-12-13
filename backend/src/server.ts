import { createApp } from './app.js';
import { openDatabase } from './database.js';
import { createLogger } from './logging.js';

const log = createLogger();
const port = Number(process.env.PORT ?? 3000);
const db = openDatabase();
const server = createApp(db, log).listen(port, () => {
  const address = server.address();
  if (address && typeof address === 'object') {
    log({ level: 'info', event: 'server.started', port: address.port });
  }
});

function shutdown() {
  server.close(() => {
    db.close();
    log({ level: 'info', event: 'server.stopped' });
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
