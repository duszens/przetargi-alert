import { openDb } from './db.ts';
import { runFetch } from './jobs.ts';

/** Pobiera ogłoszenia z ostatnich N dni (domyślnie 2). Użycie: npm run fetch -- --days 7 */
const i = process.argv.indexOf('--days');
const total = await runFetch(openDb(), i > 0 ? Number(process.argv[i + 1]) : 2);
console.log(`Gotowe: ${total} ogłoszeń zapisanych/odświeżonych.`);
