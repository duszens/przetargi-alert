import { existsSync, readFileSync } from 'node:fs';
import { fetchDay } from './bzp.ts';
import { config } from './config.ts';
import { markSent, unsentSince, upsertNotices, type Db } from './db.ts';
import { renderDigest, subject, type DigestLinks } from './digest.ts';
import { sendMail } from './mail.ts';
import { matchAll } from './match.ts';
import { activeSubscribers, migrateSubscribers, purgeStalePending } from './subscribers.ts';
import type { Subscriber } from './types.ts';

const DAY = 86_400_000;

/** Pobiera ogłoszenia z ostatnich `days` dni. */
export async function runFetch(db: Db, days = 2, log = console.log) {
  let total = 0;
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(Date.now() - i * DAY).toISOString().slice(0, 10);
    const notices = await fetchDay(day);
    total += upsertNotices(db, notices);
    log(`Pobrano ${day}: ${notices.length} ogłoszeń`);
  }
  return total;
}

/** Klienci z bazy (zapisani przez stronę) + opcjonalnie ręcznie dodani w config/subscribers.json. */
function allSubscribers(db: Db): (Subscriber & { token?: string })[] {
  const list: (Subscriber & { token?: string })[] = activeSubscribers(db);
  if (existsSync(config.subscribersPath)) {
    const manual = JSON.parse(readFileSync(config.subscribersPath, 'utf8')) as Subscriber[];
    list.push(...manual.filter((s) => s.active !== false));
  }
  return list;
}

export const linksFor = (token?: string): DigestLinks | undefined =>
  token ? { settings: `${config.siteUrl}/ustawienia?t=${token}`, unsubscribe: `${config.siteUrl}/wypisz?t=${token}` } : undefined;

export async function runSend(db: Db, opts: { dryRun?: boolean; log?: (s: string) => void } = {}) {
  const log = opts.log ?? console.log;
  migrateSubscribers(db);
  const purged = purgeStalePending(db);
  if (purged) log(`Usunięto ${purged} niepotwierdzonych zapisów starszych niż 30 dni`);
  const since = new Date(Date.now() - 3 * DAY).toISOString();
  let mails = 0;
  for (const sub of allSubscribers(db)) {
    const items = matchAll(unsentSince(db, sub.id, since), sub.filters);
    if (!items.length) { log(`${sub.id}: brak nowych dopasowań`); continue; }
    if (opts.dryRun) {
      log(`${sub.id}: ${items.length} dopasowań (dry-run)`);
      for (const m of items.slice(0, 5)) log(`   - ${m.notice.title.slice(0, 90)}`);
      continue;
    }
    const result = await sendMail(sub.email, subject(items), renderDigest(sub, items, Date.now(), linksFor(sub.token)));
    markSent(db, sub.id, items.map((m) => m.notice.noticeNumber));
    mails++;
    log(`${sub.id}: ${items.length} dopasowań → ${result}`);
  }
  return mails;
}

/** Pierwszy mail po potwierdzeniu: dopasowania z ostatnich 7 dni — klient od razu widzi wartość. */
export async function sendWelcomeDigest(db: Db, sub: Subscriber & { token: string }) {
  const since = new Date(Date.now() - 7 * DAY).toISOString();
  const items = matchAll(unsentSince(db, sub.id, since), sub.filters);
  if (!items.length) return 0;
  await sendMail(sub.email, `Na dobry początek: ${subject(items)} z ostatnich 7 dni`, renderDigest(sub, items, Date.now(), linksFor(sub.token)));
  markSent(db, sub.id, items.map((m) => m.notice.noticeNumber));
  return items.length;
}
