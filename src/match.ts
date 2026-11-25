import type { Filters, Notice } from './types.ts';

/** Małe litery + bez polskich znaków, żeby „dachu” pasowało do „dach”, a „elewacja” do „elewac”. */
export function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ');
}

const DAY = 86_400_000;

export interface MatchResult {
  ok: boolean;
  /** Dlaczego pasuje — pokazujemy to klientowi w mailu („pasuje: dach, CPV 4526…”). */
  reasons: string[];
}

/**
 * Reguły:
 *  - województwo i rodzaj zamówienia: pusta lista = bez ograniczeń,
 *  - branża: pasuje, gdy trafia KTÓRYKOLWIEK prefiks CPV LUB słowo kluczowe
 *    (gdy obie listy puste — każde ogłoszenie),
 *  - słowa wykluczające odrzucają ogłoszenie,
 *  - minDaysToDeadline: pomijamy przetargi, na które zostało za mało czasu.
 */
export function matchNotice(n: Notice, f: Filters, now = Date.now()): MatchResult {
  const no = { ok: false, reasons: [] };
  if (f.provinces?.length && !f.provinces.includes(n.province)) return no;
  if (f.orderTypes?.length && !f.orderTypes.includes(n.orderType)) return no;

  if (f.minDaysToDeadline && n.deadline) {
    const daysLeft = (Date.parse(n.deadline) - now) / DAY;
    if (daysLeft < f.minDaysToDeadline) return no;
  }

  const text = norm(`${n.title} ${n.cpvLabel}`);
  if (f.excludeKeywords?.some((k) => text.includes(norm(k)))) return no;

  const reasons: string[] = [];
  for (const p of f.cpvPrefixes ?? []) if (n.cpv.some((c) => c.startsWith(p))) reasons.push(`CPV ${p}…`);
  for (const k of f.keywords ?? []) if (text.includes(norm(k))) reasons.push(`„${k}”`);

  const hasIndustryFilter = (f.cpvPrefixes?.length ?? 0) + (f.keywords?.length ?? 0) > 0;
  if (hasIndustryFilter && reasons.length === 0) return no;
  return { ok: true, reasons };
}

export function matchAll(notices: Notice[], f: Filters, now = Date.now()) {
  return notices
    .map((n) => ({ notice: n, ...matchNotice(n, f, now) }))
    .filter((m) => m.ok)
    .sort((a, b) => (a.notice.deadline ?? '9').localeCompare(b.notice.deadline ?? '9'));
}
