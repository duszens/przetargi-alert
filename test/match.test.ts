import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractField } from '../src/bzp.ts';
import { matchAll, matchNotice, norm } from '../src/match.ts';
import type { Notice } from '../src/types.ts';

const NOW = Date.parse('2026-11-24T08:00:00Z');
const base: Notice = {
  noticeNumber: '2026/BZP 00000001/01',
  objectId: 'x',
  publicationDate: '2026-11-23T06:00:00Z',
  deadline: '2026-12-07T11:00:00Z',
  orderType: 'Works',
  title: 'Termomodernizacja budynku szkoły wraz z wymianą pokrycia dachu',
  cpv: ['45261000', '45321000'],
  cpvLabel: '45261000-4 (Wykonywanie pokryć i konstrukcji dachowych)',
  buyer: 'Gmina Testowo',
  city: 'Katowice',
  province: 'PL24',
  belowEu: true,
  value: null,
  procedureUrl: null,
};

test('norm usuwa polskie znaki', () => {
  assert.equal(norm('Łódź Żółć Ślęża'), 'lodz zolc sleza');
});

test('pasuje po słowie kluczowym i CPV', () => {
  const r = matchNotice(base, { keywords: ['dach'], cpvPrefixes: ['4526'] }, NOW);
  assert.ok(r.ok);
  assert.deepEqual(r.reasons, ['CPV 4526…', '„dach”']);
});

test('województwo i rodzaj zamówienia ograniczają wyniki', () => {
  assert.equal(matchNotice(base, { provinces: ['PL12'] }, NOW).ok, false);
  assert.equal(matchNotice(base, { orderTypes: ['Services'] }, NOW).ok, false);
  assert.equal(matchNotice(base, { provinces: ['PL24'], orderTypes: ['Works'] }, NOW).ok, true);
});

test('słowa wykluczające odrzucają', () => {
  assert.equal(matchNotice(base, { keywords: ['dach'], excludeKeywords: ['szkoł'] }, NOW).ok, false);
});

test('za krótki termin na ofertę odrzuca', () => {
  assert.equal(matchNotice(base, { minDaysToDeadline: 20 }, NOW).ok, false);
  assert.equal(matchNotice(base, { minDaysToDeadline: 5 }, NOW).ok, true);
});

test('brak trafienia branżowego = brak dopasowania', () => {
  assert.equal(matchNotice(base, { keywords: ['oprogramowani'] }, NOW).ok, false);
});

test('matchAll sortuje po najbliższym terminie', () => {
  const later = { ...base, noticeNumber: 'b', deadline: '2026-12-20T10:00:00Z' };
  const sooner = { ...base, noticeNumber: 'a', deadline: '2026-12-01T10:00:00Z' };
  assert.deepEqual(matchAll([later, sooner], {}, NOW).map((m) => m.notice.noticeNumber), ['a', 'b']);
});

test('extractField czyta wartość z HTML ogłoszenia', () => {
  const html = `<h3 class="mb-0">3.1.) Adres strony internetowej prowadzonego postępowania</h3>
    <p class="mb-0">  https://platformazakupowa.pl/pn/test  </p>
    <h3 class="mb-0">4.1.5.) Wartość zamówienia: <span class="normal">120000,00 PLN</span></h3>`;
  assert.equal(extractField(html, /3\.1\.\)\s*Adres strony internetowej prowadzonego postępowania/), 'https://platformazakupowa.pl/pn/test');
  assert.equal(extractField(html, /4\.1\.[56]\.?\)\s*(?:Łączna w|W)artość[^:<]*:/), '120000,00 PLN');
});
