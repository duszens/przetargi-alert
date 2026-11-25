import { PROVINCES } from './provinces.ts';
import type { Notice } from './types.ts';

/**
 * Publiczne API Biuletynu Zamówień Publicznych (platforma e-Zamówienia).
 * Bez klucza. Limit: max 500 wyników na zapytanie i brak stronicowania,
 * dlatego dzielimy pobieranie: dzień × województwo (a w razie potrzeby × rodzaj zamówienia).
 */
const API = 'https://ezamowienia.gov.pl/mo-board/api/v1/notice';
const PAGE_LIMIT = 500;
const ORDER_TYPES = ['Works', 'Delivery', 'Services'];

export const noticeUrl = (objectId: string) =>
  `https://ezamowienia.gov.pl/mo-client-board/bzp/notice-details/id/${objectId}`;

interface RawNotice {
  noticeNumber: string;
  objectId: string;
  publicationDate: string;
  submittingOffersDate: string | null;
  orderType: string;
  orderObject: string;
  cpvCode: string | null;
  organizationName: string;
  organizationCity: string;
  organizationProvince: string;
  isTenderAmountBelowEU: boolean;
  htmlBody?: string | null;
}

async function query(params: Record<string, string>, attempt = 0): Promise<RawNotice[]> {
  const url = `${API}?${new URLSearchParams({ NoticeType: 'ContractNotice', PageSize: String(PAGE_LIMIT), ...params })}`;
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'przetargi-alert/0.1' },
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`BZP HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as RawNotice[];
  } catch (e) {
    if (attempt >= 3) throw e;
    await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
    return query(params, attempt + 1);
  }
}

/** Wszystkie ogłoszenia o zamówieniu z jednego dnia (YYYY-MM-DD). */
export async function fetchDay(day: string, log: (s: string) => void = () => {}): Promise<Notice[]> {
  const base = { PublicationDateFrom: day, PublicationDateTo: day };
  const out = new Map<string, Notice>();
  for (const prov of Object.keys(PROVINCES)) {
    let rows = await query({ ...base, OrganizationProvince: prov });
    if (rows.length >= PAGE_LIMIT) {
      // Za dużo naraz — dzielimy jeszcze po rodzaju zamówienia.
      rows = [];
      for (const ot of ORDER_TYPES) {
        const part = await query({ ...base, OrganizationProvince: prov, OrderType: ot });
        if (part.length >= PAGE_LIMIT) log(`  ! ${day} ${prov} ${ot}: limit 500 — część ogłoszeń może brakować`);
        rows.push(...part);
      }
    }
    for (const r of rows) out.set(r.noticeNumber, toNotice(r));
    log(`  ${day} ${prov} (${PROVINCES[prov]}): ${rows.length}`);
  }
  return [...out.values()];
}

export function toNotice(r: RawNotice): Notice {
  const html = r.htmlBody ?? '';
  return {
    noticeNumber: r.noticeNumber,
    objectId: r.objectId,
    publicationDate: r.publicationDate,
    deadline: r.submittingOffersDate,
    orderType: r.orderType,
    title: r.orderObject.replace(/\s+/g, ' ').trim(),
    cpv: [...new Set((r.cpvCode ?? '').match(/\d{8}/g) ?? [])],
    cpvLabel: r.cpvCode ?? '',
    buyer: r.organizationName,
    city: r.organizationCity,
    province: r.organizationProvince,
    belowEu: r.isTenderAmountBelowEU,
    value: extractField(html, /4\.1\.[56]\.?\)\s*(?:Łączna w|W)artość[^:<]*:/),
    procedureUrl: extractField(html, /3\.1\.\)\s*Adres strony internetowej prowadzonego postępowania/),
  };
}

/** Wyciąga tekst występujący w HTML ogłoszenia zaraz po nagłówku pasującym do `label`. */
export function extractField(html: string, label: RegExp): string | null {
  const m = label.exec(html);
  if (!m) return null;
  const rest = html.slice(m.index + m[0].length, m.index + m[0].length + 1500);
  const text = rest
    .replace(/<\/h3>|<\/p>/g, '\n')
    .replace(/<[^>]+>/g, ' ')
    .split('\n')
    .map((s) => s.replace(/\s+/g, ' ').replace(/^[:\s]+/, '').trim())
    .find((s) => s.length > 0);
  return text ? text.slice(0, 300) : null;
}

/** „4450254,63 PLN” → „4 450 254,63 PLN” (czytelniej w mailu i na stronie). */
export const prettyValue = (v: string | null) =>
  v ? v.replace(/\d{4,}(?=[,.]\d{2}\b|\s*(?:PLN|zł)|$)/g, (n) => Number(n).toLocaleString('pl-PL')) : v;
