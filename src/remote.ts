import { existsSync, readFileSync } from 'node:fs';
import { fetchDay } from './bzp.ts';
import { config } from './config.ts';
import { renderDigest, subject } from './digest.ts';
import { prefsToFilters, type SubscriptionPrefs } from './industries.ts';
import { linksFor } from './jobs.ts';
import { sendMail } from './mail.ts';
import { matchAll } from './match.ts';
import type { Notice, Subscriber } from './types.ts';

/**
 * Tryb „hosting PHP + GitHub Actions”: baza klientów i ogłoszeń żyje na serwerze (php/),
 * a tutaj pobieramy BZP, dopasowujemy i wysyłamy maile, zapisując stan przez API wewnętrzne.
 */
const DAY = 86_400_000;

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!config.apiToken) throw new Error('Brak API_TOKEN (sekret repo) — nie mogę połączyć się z backendem PHP');
  const res = await fetch(`${config.apiUrl}/${path}`, {
    method,
    headers: { 'content-type': 'application/json', accept: 'application/json', 'x-api-token': config.apiToken, 'user-agent': 'przetargi-alert-worker/1.0' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`API ${method} ${path}: HTTP ${res.status} ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`API ${method} ${path}: odpowiedź to nie JSON (sprawdź .htaccess i PHP): ${text.slice(0, 200)}`);
  }
}

/** Pobiera BZP z ostatnich `days` dni i wysyła na serwer paczkami. */
export async function pushNotices(days: number, log = console.log) {
  let total = 0;
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(Date.now() - i * DAY).toISOString().slice(0, 10);
    const notices = await fetchDay(day);
    for (let j = 0; j < notices.length; j += 300) {
      const r = await api<{ saved: number }>('POST', 'internal/notices', { notices: notices.slice(j, j + 300) });
      total += r.saved;
    }
    log(`Pobrano ${day}: ${notices.length} ogłoszeń`);
  }
  return total;
}

interface RemoteSub { id: string; email: string; name: string; token: string; prefs: SubscriptionPrefs; welcome: boolean }
interface State { notices: Notice[]; subscribers: RemoteSub[]; sent: Record<string, string[]>; purged: number }

export async function remoteSend(opts: { dryRun?: boolean; log?: (s: string) => void } = {}) {
  const log = opts.log ?? console.log;
  const state = await api<State>('POST', 'internal/state', { days: 7 });
  if (state.purged) log(`Usunięto ${state.purged} niepotwierdzonych zapisów starszych niż 30 dni`);
  log(`Stan z serwera: ${state.notices.length} ogłoszeń z 7 dni, ${state.subscribers.length} aktywnych klientów`);

  type Target = Subscriber & { token?: string; welcome?: boolean };
  const targets: Target[] = state.subscribers.map((s) => ({
    id: s.id, email: s.email, name: s.name, active: true, filters: prefsToFilters(s.prefs), token: s.token, welcome: s.welcome,
  }));
  // Ręcznie dodani klienci (sekret SUBSCRIBERS_JSON → config/subscribers.json).
  if (existsSync(config.subscribersPath)) {
    const raw = readFileSync(config.subscribersPath, 'utf8').trim();
    if (raw) targets.push(...(JSON.parse(raw) as Subscriber[]).filter((s) => s.active !== false));
  }

  let mails = 0;
  for (const sub of targets) {
    // Nowy klient dostaje na start dopasowania z 7 dni, potem tylko z ostatnich 3.
    const since = new Date(Date.now() - (sub.welcome ? 7 : 3) * DAY).toISOString();
    const sent = new Set(state.sent[sub.id] ?? []);
    const fresh = state.notices.filter((n) => n.publicationDate >= since && !sent.has(n.noticeNumber));
    const items = matchAll(fresh, sub.filters);
    if (!items.length) {
      log(`${sub.id}: brak nowych dopasowań`);
      if (sub.welcome && !opts.dryRun) await api('POST', 'internal/sent', { subscriberId: sub.id, noticeNumbers: [], welcomed: true });
      continue;
    }
    if (opts.dryRun) {
      log(`${sub.id}: ${items.length} dopasowań (dry-run)`);
      for (const m of items.slice(0, 5)) log(`   - ${m.notice.title.slice(0, 90)}`);
      continue;
    }
    try {
      const title = sub.welcome ? `Na dobry początek: ${subject(items)} z ostatnich 7 dni` : subject(items);
      const result = await sendMail(sub.email, title, renderDigest(sub, items, Date.now(), linksFor(sub.token)));
      await api('POST', 'internal/sent', { subscriberId: sub.id, noticeNumbers: items.map((m) => m.notice.noticeNumber), welcomed: sub.welcome });
      mails++;
      log(`${sub.id}: ${items.length} dopasowań → ${result}`);
    } catch (e) {
      // Jeden błędny adres nie może zatrzymać wysyłki do pozostałych.
      process.exitCode = 1;
      log(`${sub.id}: BŁĄD ${(e as Error).message}`);
    }
  }
  return mails;
}
