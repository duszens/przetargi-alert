import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import { rmSync } from 'node:fs';

// Maile lądują w katalogu tymczasowym (brak SMTP); baza w pamięci.
process.env.SMTP_HOST = '';
const { mkdtempSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
process.env.MAIL_OUT_DIR = mkdtempSync(`${tmpdir()}/pa-mail-`);
const { openDb, upsertNotices } = await import('../src/db.ts');
const { createApp } = await import('../src/server.ts');
const { findByEmail } = await import('../src/subscribers.ts');
const { isNip } = await import('../src/validate.ts');
const { prefsToFilters } = await import('../src/industries.ts');

const db = openDb(':memory:');
let server: Server;
let base = '';

before(async () => {
  upsertNotices(db, [{
    noticeNumber: 'T/1', objectId: 'o1', publicationDate: new Date(Date.now() - 86_400_000).toISOString(),
    deadline: new Date(Date.now() + 10 * 86_400_000).toISOString(), orderType: 'Works',
    title: 'Remont dachu szkoły podstawowej', cpv: ['45261000'], cpvLabel: '45261000-4 (Wykonywanie pokryć dachowych)',
    buyer: 'Gmina Testowo', city: 'Katowice', province: 'PL24', belowEu: true, value: null, procedureUrl: null,
  }]);
  server = createServer(createApp(db));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
after(() => { server.close(); rmSync(process.env.MAIL_OUT_DIR!, { recursive: true, force: true }); });

const post = (path: string, body: unknown, method = 'POST') =>
  fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const valid = {
  email: 'Biuro@Firma-Test.pl', company: 'Firma Test', nip: '', phone: '', plan: 'firma', terms: true,
  industries: ['dachy'], provinces: ['PL24'], orderTypes: [], keywords: 'boisko, plac zabaw', excludeKeywords: '', minDaysToDeadline: 3,
};

test('NIP — suma kontrolna', () => {
  assert.equal(isNip('526-000-12-46'), true);
  assert.equal(isNip('5260001247'), false);
});

test('szablon branży → filtry', () => {
  const f = prefsToFilters({ industries: ['dachy'], provinces: [], orderTypes: [], keywords: ['boisko'], excludeKeywords: [], minDaysToDeadline: 3 });
  assert.ok(f.cpvPrefixes!.includes('45261'));
  assert.ok(f.keywords!.includes('boisko') && f.keywords!.includes('dach'));
  assert.deepEqual(f.orderTypes, ['Works']);
});

test('strona główna i dokumenty prawne', async () => {
  for (const p of ['/', '/regulamin', '/polityka-prywatnosci', '/ustawienia', '/style.css']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.ok(r.headers.get('content-security-policy'));
  }
  assert.equal((await fetch(base + '/nie-ma')).status, 404);
  assert.equal((await fetch(base + '/../package.json')).status, 404);
});

test('podgląd branży liczy prawdziwe ogłoszenia', async () => {
  const r = await (await post('/api/preview', { industries: ['dachy'], provinces: ['PL24'] })).json();
  assert.equal(r.count, 1);
  const r2 = await (await post('/api/preview', { industries: ['dachy'], provinces: ['PL12'] })).json();
  assert.equal(r2.count, 0);
});

test('walidacja formularza zwraca błędy pól', async () => {
  const r = await post('/api/signup', { ...valid, email: 'zly', terms: false, nip: '123', industries: [], keywords: '' });
  assert.equal(r.status, 422);
  const { fields } = await r.json();
  assert.deepEqual(Object.keys(fields).sort(), ['email', 'industries', 'nip', 'terms']);
});

test('honeypot: bot dostaje „ok”, ale nic nie jest zapisane', async () => {
  const r = await post('/api/signup', { ...valid, email: 'bot@spam.pl', website: 'http://spam' });
  assert.equal(r.status, 200);
  assert.equal(findByEmail(db, 'bot@spam.pl'), undefined);
});

test('pełny cykl: zapis → potwierdzenie → ustawienia → wypisanie', async () => {
  assert.equal((await post('/api/signup', valid)).status, 200);
  const pending = findByEmail(db, 'biuro@firma-test.pl')!;
  assert.equal(pending.status, 'pending');
  assert.deepEqual(pending.prefs.keywords, ['boisko', 'plac zabaw']);

  const c = await (await post('/api/confirm', { t: pending.token })).json();
  assert.equal(c.ok, true);
  assert.ok(Date.parse(c.trialUntil) > Date.now() + 13 * 86_400_000);
  assert.equal(findByEmail(db, 'biuro@firma-test.pl')!.status, 'active');

  const s = await (await fetch(`${base}/api/subscription?t=${pending.token}`)).json();
  assert.equal(s.company, 'Firma Test');
  const u = await post('/api/subscription', { t: pending.token, ...valid, provinces: [], industries: ['drogi'] }, 'PUT');
  assert.equal(u.status, 200);
  assert.deepEqual(findByEmail(db, 'biuro@firma-test.pl')!.prefs.industries, ['drogi']);

  assert.equal((await post('/api/unsubscribe', { t: pending.token })).status, 200);
  assert.equal(findByEmail(db, 'biuro@firma-test.pl')!.status, 'unsubscribed');
  assert.equal((await post('/api/confirm', { t: 'zly-token' })).status, 404);
});

test('limit prób zapisu z jednego IP', async () => {
  let last = 0;
  for (let i = 0; i < 7; i++) last = (await post('/api/signup', { ...valid, email: `x${i}@firma.pl` })).status;
  assert.equal(last, 429);
});
