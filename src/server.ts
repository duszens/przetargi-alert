import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { noticeUrl, prettyValue } from './bzp.ts';
import { config } from './config.ts';
import { allSince, openDb, type Db } from './db.ts';
import { confirmEmail, welcomeEmail } from './emails.ts';
import { INDUSTRIES, prefsToFilters } from './industries.ts';
import { runFetch, runSend, sendWelcomeDigest } from './jobs.ts';
import { sendMail } from './mail.ts';
import { matchAll } from './match.ts';
import { ORDER_TYPES, PROVINCES } from './provinces.ts';
import {
  PLANS, TRIAL_DAYS, confirm, createPending, findByToken, migrateSubscribers, stats, unsubscribe, updatePrefs,
} from './subscribers.ts';
import { ValidationError, parsePrefs, parseSignup } from './validate.ts';

const WEB = fileURLToPath(new URL('../web/', import.meta.url));
const DAY = 86_400_000;

// ---------- pomocnicze ----------
const json = (res: ServerResponse, status: number, data: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
};

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += c.length;
    if (size > 32_000) throw new HttpErr(413, 'Za duże zapytanie');
    chunks.push(c);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    throw new HttpErr(400, 'Nieprawidłowy JSON');
  }
}

class HttpErr extends Error {
  status: number;
  constructor(status: number, msg: string) { super(msg); this.status = status; }
}

/** Prosty limit zapytań na IP (w pamięci). */
const hits = new Map<string, number[]>();
function rateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
  if (arr.length >= max) throw new HttpErr(429, 'Za dużo prób — spróbuj za kilka minut');
  arr.push(now);
  hits.set(key, arr);
}
const clientIp = (req: IncomingMessage) =>
  (process.env.TRUST_PROXY ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '') || req.socket.remoteAddress || '?';

const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
};
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};
const PAGES: Record<string, string> = {
  '/': 'index.html', '/ustawienia': 'ustawienia.html', '/potwierdz': 'potwierdz.html', '/wypisz': 'wypisz.html',
  '/regulamin': 'regulamin.html', '/polityka-prywatnosci': 'polityka-prywatnosci.html',
};

async function serveStatic(res: ServerResponse, pathname: string) {
  const file = PAGES[pathname] ?? normalize(pathname).replace(/^([/\\])+/, '').replace(/\.\.[/\\]/g, '');
  try {
    let body: Buffer | string = await readFile(join(WEB, file));
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    if (file.endsWith('.html')) {
      // Dane sprzedawcy i adres strony wstawiane w szablony stron (regulamin, stopka).
      body = body.toString('utf8')
        .replaceAll('{{COMPANY_NAME}}', config.company.name)
        .replaceAll('{{COMPANY_ADDRESS}}', config.company.address)
        .replaceAll('{{COMPANY_NIP}}', config.company.nip)
        .replaceAll('{{CONTACT_EMAIL}}', config.company.email)
        .replaceAll('{{SITE_URL}}', config.siteUrl)
        .replaceAll('{{TRIAL_DAYS}}', String(TRIAL_DAYS));
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': file.endsWith('.html') ? 'no-cache' : 'public, max-age=3600', ...SECURITY_HEADERS });
    res.end(body);
  } catch {
    const body = await readFile(join(WEB, '404.html')).catch(() => 'Nie znaleziono');
    res.writeHead(404, { 'content-type': TYPES['.html'], ...SECURITY_HEADERS });
    res.end(body);
  }
}

// ---------- API ----------
function publicStats(db: Db) {
  const q = (sql: string, ...p: string[]) => (db.prepare(sql).get(...p) as { n: number | null }).n ?? 0;
  const since7 = new Date(Date.now() - 7 * DAY).toISOString();
  const last = db.prepare('SELECT max(publication_date) d FROM notices').get() as { d: string | null };
  const byType = db.prepare('SELECT order_type t, count(*) n FROM notices WHERE publication_date >= ? GROUP BY order_type').all(since7) as { t: string; n: number }[];
  const lastDay = last.d?.slice(0, 10);
  return {
    last7days: q('SELECT count(*) n FROM notices WHERE publication_date >= ?', since7),
    lastDay,
    lastDayCount: lastDay ? q('SELECT count(*) n FROM notices WHERE substr(publication_date,1,10) = ?', lastDay) : 0,
    byType: Object.fromEntries(byType.map((r) => [r.t, r.n])),
  };
}

function preview(db: Db, body: Record<string, unknown>) {
  const errors: Record<string, string> = {};
  const prefs = parsePrefs(body, errors);
  if (Object.keys(errors).length) throw new ValidationError(errors);
  const notices = allSince(db, new Date(Date.now() - 7 * DAY).toISOString());
  // minDaysToDeadline pomijamy — pokazujemy, ile było ogłoszeń, a nie ile jeszcze trwa
  const items = matchAll(notices, { ...prefsToFilters(prefs), minDaysToDeadline: 0 });
  return {
    count: items.length,
    examples: items.slice(0, 5).map(({ notice: n }) => ({
      title: n.title, buyer: n.buyer, city: n.city, province: PROVINCES[n.province] ?? n.province,
      deadline: n.deadline, value: prettyValue(n.value), url: noticeUrl(n.objectId),
    })),
  };
}

export function createApp(db: Db) {
  migrateSubscribers(db);

  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname.replace(/\/$/, '') || '/';
    const ip = clientIp(req);
    try {
      if (path.startsWith('/api/')) {
        if (req.method === 'GET' && path === '/api/meta') {
          return json(res, 200, {
            industries: INDUSTRIES.map(({ id, name }) => ({ id, name })),
            provinces: PROVINCES, orderTypes: ORDER_TYPES, plans: PLANS, trialDays: TRIAL_DAYS,
          });
        }
        if (req.method === 'GET' && path === '/api/stats') return json(res, 200, publicStats(db));
        if (req.method === 'POST' && path === '/api/preview') {
          rateLimit(`preview:${ip}`, 30, 60_000);
          return json(res, 200, preview(db, await readBody(req)));
        }
        if (req.method === 'POST' && path === '/api/signup') {
          const body = await readBody(req);
          if (body.website) return json(res, 200, { ok: true }); // honeypot — bot, udajemy sukces
          rateLimit(`signup:${ip}`, 5, 10 * 60_000);
          const data = parseSignup(body);
          const { row, existedActive } = createPending(db, { ...data, ip });
          if (!existedActive) {
            const m = confirmEmail(row);
            await sendMail(row.email, m.subject, m.html);
          }
          // Ta sama odpowiedź niezależnie od tego, czy adres już istniał (nie zdradzamy, kto jest klientem).
          return json(res, 200, { ok: true });
        }
        if (req.method === 'POST' && path === '/api/confirm') {
          rateLimit(`token:${ip}`, 30, 60_000);
          const { t } = await readBody(req);
          const before = typeof t === 'string' ? findByToken(db, t) : undefined;
          const row = before && confirm(db, before.token);
          if (!row) throw new HttpErr(404, 'Link wygasł lub jest nieprawidłowy');
          if (before!.status !== 'active') {
            const sub = { id: row.id, email: row.email, name: row.company, filters: prefsToFilters(row.prefs), token: row.token };
            const n = await sendWelcomeDigest(db, sub).catch(() => 0);
            const m = welcomeEmail(row, n);
            await sendMail(row.email, m.subject, m.html);
          }
          return json(res, 200, { ok: true, email: row.email, trialUntil: row.trial_until, settings: `/ustawienia?t=${row.token}` });
        }
        if (req.method === 'POST' && path === '/api/unsubscribe') {
          rateLimit(`token:${ip}`, 30, 60_000);
          const { t } = await readBody(req);
          const row = typeof t === 'string' ? unsubscribe(db, t) : undefined;
          if (!row) throw new HttpErr(404, 'Link wygasł lub jest nieprawidłowy');
          return json(res, 200, { ok: true, email: row.email });
        }
        if (path === '/api/subscription') {
          rateLimit(`token:${ip}`, 60, 60_000);
          if (req.method === 'GET') {
            const row = findByToken(db, url.searchParams.get('t') ?? '');
            if (!row) throw new HttpErr(404, 'Link wygasł lub jest nieprawidłowy');
            return json(res, 200, { email: row.email, company: row.company, plan: row.plan, status: row.status, prefs: row.prefs, trialUntil: row.trial_until, paidUntil: row.paid_until });
          }
          if (req.method === 'PUT') {
            const body = await readBody(req);
            const errors: Record<string, string> = {};
            const prefs = parsePrefs(body, errors);
            if (Object.keys(errors).length) throw new ValidationError(errors);
            const row = updatePrefs(db, String(body.t ?? ''), prefs, typeof body.company === 'string' && body.company.trim().length >= 2 ? body.company.trim().slice(0, 120) : undefined);
            if (!row) throw new HttpErr(404, 'Link wygasł lub jest nieprawidłowy');
            return json(res, 200, { ok: true });
          }
        }
        throw new HttpErr(404, 'Nie ma takiego adresu API');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpErr(405, 'Metoda niedozwolona');
      if (path === '/healthz') return json(res, 200, { ok: true, ...stats(db) });
      return await serveStatic(res, path);
    } catch (e) {
      if (e instanceof ValidationError) return json(res, 422, { error: e.message, fields: e.fields });
      if (e instanceof HttpErr) return json(res, e.status, { error: e.message });
      console.error(e);
      return json(res, 500, { error: 'Błąd serwera — spróbuj ponownie za chwilę' });
    }
  };
}

// ---------- harmonogram ----------
function startScheduler(db: Db) {
  if (!config.scheduleTimes.length) return;
  const done = new Set<string>();
  let running = false;
  setInterval(async () => {
    const now = new Date();
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Warsaw', weekday: 'short', hour: '2-digit', minute: '2-digit', year: 'numeric', month: '2-digit', day: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((p) => [p.type, p.value]));
    const hm = `${parts.hour}:${parts.minute}`;
    const slot = `${parts.year}-${parts.month}-${parts.day} ${hm}`;
    if (['Sat', 'Sun'].includes(parts.weekday) || !config.scheduleTimes.includes(hm) || done.has(slot) || running) return;
    done.add(slot);
    running = true;
    try {
      console.log(`[harmonogram] ${slot}: pobieranie i wysyłka`);
      await runFetch(db, 2);
      await runSend(db);
    } catch (e) {
      console.error('[harmonogram] błąd', e);
    } finally {
      running = false;
    }
  }, 20_000);
  console.log(`Harmonogram: dni robocze o ${config.scheduleTimes.join(', ')} (czas PL)`);
}

if (import.meta.main) {
  const db = openDb();
  createServer(createApp(db)).listen(config.port, config.host, () => {
    console.log(`Przetargi Alert: http://${config.host}:${config.port}`);
  });
  startScheduler(db);
}
