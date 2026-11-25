import { config } from './config.ts';
import { api, pushNotices, remoteSend } from './remote.ts';

/**
 * Obsługa backendu PHP na hostingu (wymaga API_TOKEN i SITE_URL / API_URL w .env lub w środowisku).
 *   npm run remote -- daily [--days 2] [--dry-run]    pobierz BZP → serwer, wyślij alerty
 *   npm run remote -- list                             lista klientów
 *   npm run remote -- paid biuro@firma.pl 2027-01-31   opłacone do dnia
 *   npm run remote -- plan biuro@firma.pl firma        zmiana planu
 */
const [cmd, a, b] = process.argv.slice(2);
const flag = (name: string) => process.argv.indexOf(name);

if ((cmd === 'daily' || cmd === 'send') && flag('--dry-run') < 0 && !config.smtp.host) {
  console.error('Brak SMTP_HOST — alerty nie zostałyby wysłane. Ustaw sekrety SMTP_* albo użyj --dry-run.');
  process.exit(1);
}

if (cmd === 'daily') {
  const d = flag('--days');
  const total = await pushNotices(d > 0 ? Number(process.argv[d + 1]) : 2);
  console.log(`Wysłano na serwer ${total} ogłoszeń.`);
  const mails = await remoteSend({ dryRun: flag('--dry-run') > 0 });
  console.log(`Gotowe: ${mails} maili.`);
} else if (cmd === 'send') {
  console.log(`Gotowe: ${await remoteSend({ dryRun: flag('--dry-run') > 0 })} maili.`);
} else if (cmd === 'paid' && a && b) {
  await api('POST', 'internal/admin/update', { email: a, paidUntil: b });
  console.log(`${a}: opłacone do ${b}`);
} else if (cmd === 'plan' && a && b) {
  await api('POST', 'internal/admin/update', { email: a, plan: b });
  console.log(`${a}: plan ${b}`);
} else if (cmd === 'list') {
  interface Row { email: string; company: string; plan: string; status: string; paid_until: string | null; trial_until: string | null; entitled: boolean }
  const { subscribers } = await api<{ subscribers: Row[] }>('GET', 'internal/admin/list');
  console.log(`${subscribers.length} klientów\n`);
  for (const r of subscribers) {
    const until = r.paid_until ?? r.trial_until;
    console.log(`${r.entitled ? '🟢' : r.status === 'pending' ? '🟡' : '⚪'} ${r.email.padEnd(32)} ${r.company.slice(0, 28).padEnd(28)} ${r.plan.padEnd(6)} ${r.status.padEnd(12)} ${r.paid_until ? 'opłacone' : 'próbny'} do ${until?.slice(0, 10) ?? '—'}`);
  }
} else {
  console.log('Użycie: npm run remote -- daily|send [--dry-run] | list | paid <email> <RRRR-MM-DD> | plan <email> <start|firma|pro>');
  process.exitCode = 1;
}
