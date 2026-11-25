import { openDb } from './db.ts';
import { isEntitled, migrateSubscribers, PLANS, type PlanId } from './subscribers.ts';

/**
 * Prosty panel administracyjny w terminalu.
 *   npm run admin -- list
 *   npm run admin -- paid biuro@firma.pl 2027-01-31      (opłacone do dnia)
 *   npm run admin -- plan biuro@firma.pl firma
 */
const [cmd, email, arg] = process.argv.slice(2);
const db = openDb();
migrateSubscribers(db);

if (cmd === 'paid' && email && arg) {
  db.prepare('UPDATE subscribers SET paid_until=? WHERE email=?').run(new Date(`${arg}T23:59:59+01:00`).toISOString(), email);
  console.log(`${email}: opłacone do ${arg}`);
} else if (cmd === 'plan' && email && arg in PLANS) {
  db.prepare('UPDATE subscribers SET plan=? WHERE email=?').run(arg as PlanId, email);
  console.log(`${email}: plan ${arg}`);
} else {
  const rows = db.prepare('SELECT * FROM subscribers ORDER BY created_at DESC').all() as Record<string, string>[];
  console.log(`${rows.length} klientów\n`);
  for (const r of rows) {
    const entitled = isEntitled({ ...r, prefs: JSON.parse(r.prefs) } as never);
    const until = r.paid_until ?? r.trial_until;
    console.log(`${entitled ? '🟢' : r.status === 'pending' ? '🟡' : '⚪'} ${r.email.padEnd(32)} ${r.company.slice(0, 28).padEnd(28)} ${r.plan.padEnd(6)} ${r.status.padEnd(12)} ${r.paid_until ? 'opłacone' : 'próbny'} do ${until?.slice(0, 10) ?? '—'}`);
  }
}
