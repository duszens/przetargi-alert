/**
 * Test backendu PHP (php/) na wbudowanym serwerze PHP + pełny cykl wysyłki z src/remote.ts.
 * Wymaga php z pdo_sqlite — bez niego test jest pomijany (w GitHub Actions jest dostępny).
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const mods = spawnSync('php', ['-m'], { encoding: 'utf8' });
const hasPhp = mods.status === 0 && /pdo_sqlite/i.test(mods.stdout);
const skip = hasPhp ? false : 'brak php z pdo_sqlite';

const TOKEN = 'test-token-0123456789abcdefghijklmnop';
const tmp = mkdtempSync(join(tmpdir(), 'pa-php-'));
const site = join(tmp, 'site');
const mailDir = join(tmp, 'mail');
let base = '';
let php: ChildProcess | undefined;

const freePort = () => new Promise<number>((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const port = (s.address() as { port: number }).port;
    s.close(() => resolve(port));
  });
});

before(async () => {
  if (!hasPhp) return;
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env, API_TOKEN: TOKEN, SITE_URL: base, MAIL_OUT_DIR: mailDir, REMOTE_DATA_DIR: join(tmp, 'data'),
    SMTP_HOST: '', COMPANY_NAME: 'Firma Testowa', CONTACT_EMAIL: 'kontakt@test.pl',
  };
  const b = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/build-site.ts', '--out', site], { env, encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', site, join(import.meta.dirname, 'php-router.php')], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${base}/api/healthz`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  // Konfiguracja dla src/remote.ts w tym procesie (config czyta env przy imporcie).
  Object.assign(process.env, { API_TOKEN: TOKEN, SITE_URL: base, API_URL: `${base}/api`, SMTP_HOST: '', MAIL_OUT_DIR: mailDir, SUBSCRIBERS_PATH: join(tmp, 'brak.json') });
});
after(() => {
  php?.kill();
  rmSync(tmp, { recursive: true, force: true });
});

const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const internal = (method: string, path: string, body?: unknown) => call(method, path, body, { 'x-api-token': TOKEN });

const DAY = 86_400_000;
const notice = (nr: string, title: string, extra: Record<string, unknown> = {}) => ({
  noticeNumber: nr, objectId: `o-${nr}`, publicationDate: new Date(Date.now() - DAY).toISOString(),
  deadline: new Date(Date.now() + 10 * DAY).toISOString(), orderType: 'Works', title, cpv: ['45000000'],
  cpvLabel: '45000000-7 (Roboty budowlane)', buyer: 'Gmina Testowo', city: 'Katowice', province: 'PL24',
  belowEu: true, value: '4450254,63 PLN', procedureUrl: null, ...extra,
});
const NOTICES = [
  notice('T/1', 'Remont dachu szkoły podstawowej', { cpv: ['45261000'], cpvLabel: '45261000-4 (Wykonywanie pokryć dachowych)' }),
  notice('T/2', 'Budowa DROGI gminnej w Łące', { province: 'PL12' }),
  notice('T/3', 'Dostawa żywności dla przedszkola', { orderType: 'Delivery', cpv: ['15800000'], cpvLabel: '15800000-6 (Różne produkty spożywcze)' }),
  notice('T/4', 'Termomodernizacja i docieplenie budynku', { deadline: new Date(Date.now() + DAY).toISOString() }),
  notice('T/5', 'Stary przetarg na elewację', { publicationDate: new Date(Date.now() - 20 * DAY).toISOString() }),
];

const mails = () => readdirSync(mailDir).map((f) => readFileSync(join(mailDir, f), 'utf8'));

test('strony i ochrona katalogu _app', { skip }, async () => {
  const html = await (await fetch(`${base}/regulamin`)).text();
  assert.ok(html.includes('Firma Testowa') && !html.includes('{{'));
  assert.equal((await fetch(`${base}/_app/config.php`)).status, 403);
});

test('API wewnętrzne wymaga tokenu', { skip }, async () => {
  assert.equal((await call('POST', 'internal/state', {})).status, 401);
  assert.equal((await call('POST', 'internal/state', {}, { 'x-api-token': 'zly' })).status, 401);
  const r = await (await internal('POST', 'internal/notices', { notices: NOTICES })).json();
  assert.equal(r.saved, NOTICES.length);
});

test('meta, statystyki i podgląd — te same dopasowania co w TS', { skip }, async () => {
  const meta = await (await call('GET', 'meta')).json();
  assert.equal(meta.industries.length, 16);
  assert.equal(meta.trialDays, 14);
  const stats = await (await call('GET', 'stats')).json();
  assert.equal(stats.last7days, 4);

  const { matchAll } = await import('../src/match.ts');
  const { prefsToFilters } = await import('../src/industries.ts');
  const recent = NOTICES.filter((n) => n.publicationDate >= new Date(Date.now() - 7 * DAY).toISOString());
  const cases = [
    { industries: ['dachy'], provinces: ['PL24'] },
    { industries: ['dachy'], provinces: ['PL12'] },
    { industries: ['drogi'], provinces: [] },
    { industries: ['zywnosc'], provinces: [] },
    { industries: [], keywords: 'łąka, DROG' },
    { industries: ['budynki', 'dachy'], excludeKeywords: 'szkoły' },
  ];
  for (const c of cases) {
    const r = await (await call('POST', 'preview', c)).json();
    const prefs = { provinces: [], orderTypes: [], keywords: [], excludeKeywords: [], ...c, minDaysToDeadline: 0 } as never as Parameters<typeof prefsToFilters>[0];
    prefs.keywords = String((c as { keywords?: string }).keywords ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 3);
    prefs.excludeKeywords = String((c as { excludeKeywords?: string }).excludeKeywords ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const expected = matchAll(recent, { ...prefsToFilters(prefs), minDaysToDeadline: 0 }).length;
    assert.equal(r.count, expected, JSON.stringify(c));
  }
  const r = await (await call('POST', 'preview', { industries: ['dachy'], provinces: ['PL24'] })).json();
  assert.equal(r.examples[0].value, '4 450 254,63 PLN');
});

const valid = {
  email: 'Biuro@Firma-Test.pl', company: 'Firma Test', nip: '', phone: '', plan: 'firma', terms: true,
  industries: ['dachy'], provinces: ['PL24'], orderTypes: [], keywords: 'boisko, plac zabaw', excludeKeywords: '', minDaysToDeadline: 3,
};

test('walidacja i honeypot', { skip }, async () => {
  const r = await call('POST', 'signup', { ...valid, email: 'zly', terms: false, nip: '123', industries: [], keywords: '' });
  assert.equal(r.status, 422);
  assert.deepEqual(Object.keys((await r.json()).fields).sort(), ['email', 'industries', 'nip', 'terms']);
  assert.equal((await call('POST', 'signup', { ...valid, email: 'bot@spam.pl', website: 'x' })).status, 200);
});

test('pełny cykl: zapis → potwierdzenie → wysyłka z GitHub Actions → ustawienia → wypisanie', { skip }, async () => {
  assert.equal((await call('POST', 'signup', valid)).status, 200);
  const confirmMail = mails().find((m) => m.includes('Potwierdź zapis'))!;
  assert.ok(confirmMail, 'brak maila z potwierdzeniem');
  const token = /potwierdz\?t=([\w-]+)/.exec(confirmMail)![1];

  const c = await (await call('POST', 'confirm', { t: token })).json();
  assert.equal(c.ok, true);
  assert.ok(Date.parse(c.trialUntil) > Date.now() + 13 * DAY);
  assert.ok(mails().some((m) => m.includes('alerty o przetargach są aktywne') && m.includes('<b>1</b> pasujących')));

  const { remoteSend } = await import('../src/remote.ts');
  const log: string[] = [];
  assert.equal(await remoteSend({ log: (s) => log.push(s) }), 1);
  const digest = mails().find((m) => m.includes('Remont dachu szkoły'))!;
  assert.ok(digest.includes(`/wypisz?t=${token}`));
  // Drugi przebieg: nic nowego (stan „wysłane” jest na serwerze).
  assert.equal(await remoteSend({ log: () => {} }), 0);

  const s = await (await call('GET', `subscription?t=${token}`)).json();
  assert.equal(s.company, 'Firma Test');
  assert.deepEqual(s.prefs.keywords, ['boisko', 'plac zabaw']);
  assert.equal((await call('PUT', 'subscription', { t: token, ...valid, industries: ['drogi'] })).status, 200);
  assert.deepEqual((await (await call('GET', `subscription?t=${token}`)).json()).prefs.industries, ['drogi']);

  await internal('POST', 'internal/admin/update', { email: 'biuro@firma-test.pl', paidUntil: '2030-01-31', plan: 'pro' });
  const list = await (await internal('GET', 'internal/admin/list')).json();
  assert.equal(list.subscribers[0].plan, 'pro');
  assert.equal(list.subscribers[0].token, undefined);

  assert.equal((await call('POST', 'unsubscribe', { t: token })).status, 200);
  const st = await (await internal('POST', 'internal/state', {})).json();
  assert.equal(st.subscribers.length, 0);
  assert.equal((await call('POST', 'confirm', { t: 'zly-token' })).status, 404);
});

test('limit prób zapisu z jednego IP', { skip }, async () => {
  let last = 0;
  for (let i = 0; i < 7; i++) last = (await call('POST', 'signup', { ...valid, email: `x${i}@firma.pl` })).status;
  assert.equal(last, 429);
});
