import { openDb } from './db.ts';
import { runSend } from './jobs.ts';
import { migrateSubscribers } from './subscribers.ts';

/** Wysyła alerty: klienci z bazy (zapis przez stronę) + config/subscribers.json. Opcja --dry-run. */
const db = openDb();
migrateSubscribers(db);
await runSend(db, { dryRun: process.argv.includes('--dry-run') });
