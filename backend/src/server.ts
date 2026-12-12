import { createApp } from './app.js';
import { openDatabase } from './database.js';

const port = Number(process.env.PORT ?? 3000);
const db = openDatabase(process.env.DATABASE_PATH ?? 'data/events.sqlite');
const server = createApp(db).listen(port, () => {
  const address = server.address();
  if (address && typeof address === 'object') {
    console.log(`Ticket booking API listening on port ${address.port}`);
  }
});

function shutdown() {
  server.close(() => db.close());
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
