import { openDatabase } from './database.js';

const email = process.argv[2]?.trim().toLowerCase();
if (!email || process.argv.length !== 3) {
  console.error('Usage: npm run admin:promote -- <registered-email>');
  process.exitCode = 1;
} else {
  const db = openDatabase();
  try {
    const account = db.prepare("UPDATE users SET role = 'admin' WHERE email = ? RETURNING email").get(email);
    if (account) {
      console.log(`${email} now has admin access.`);
    } else {
      console.error('Register this email before promoting it.');
      process.exitCode = 1;
    }
  } finally {
    db.close();
  }
}
