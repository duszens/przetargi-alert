import { noticeUrl, prettyValue } from './bzp.ts';
import { ORDER_TYPES, PROVINCES } from './provinces.ts';
import type { Notice, Subscriber } from './types.ts';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Warsaw' }) : '—';

function daysLeft(iso: string | null, now: number) {
  if (!iso) return '';
  const d = Math.floor((Date.parse(iso) - now) / 86_400_000);
  return d <= 0 ? 'ostatni dzień!' : d === 1 ? 'jutro' : `za ${d} dni`;
}

export interface DigestItem { notice: Notice; reasons: string[] }
export interface DigestLinks { settings: string; unsubscribe: string }

export function subject(items: DigestItem[]) {
  const n = items.length;
  const word = n === 1 ? 'nowy przetarg' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'nowe przetargi' : 'nowych przetargów';
  return `${n} ${word} dla Twojej firmy`;
}

/** Mail HTML: prosta tabela, czytelna też w Gmailu na telefonie (style inline). */
export function renderDigest(sub: Subscriber, items: DigestItem[], now = Date.now(), links?: DigestLinks): string {
  const cards = items.map(({ notice: n, reasons }) => `
    <tr><td style="padding:14px 0;border-bottom:1px solid #e5e7eb">
      <div style="font-size:12px;color:#6b7280">${esc(ORDER_TYPES[n.orderType] ?? n.orderType)} · ${esc(n.city)}, ${esc(PROVINCES[n.province] ?? n.province)}</div>
      <a href="${noticeUrl(n.objectId)}" style="font-size:16px;font-weight:600;color:#1d4ed8;text-decoration:none">${esc(n.title)}</a>
      <div style="font-size:14px;color:#111827;margin-top:4px">${esc(n.buyer)}</div>
      <div style="font-size:14px;margin-top:6px">
        ⏰ Oferty do: <b>${fmtDate(n.deadline)}</b> <span style="color:#b45309">(${daysLeft(n.deadline, now)})</span>
        ${n.value ? `<br>💰 Wartość: ${esc(prettyValue(n.value)!)}` : ''}
      </div>
      <div style="font-size:12px;color:#6b7280;margin-top:6px">
        Pasuje: ${esc(reasons.join(', ') || 'region / rodzaj')} · ${esc(n.noticeNumber)}
        ${n.procedureUrl ? ` · <a href="${esc(n.procedureUrl)}" style="color:#6b7280">dokumenty</a>` : ''}
      </div>
    </td></tr>`).join('');

  return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>${esc(subject(items))}</title></head>
<body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="100%" style="max-width:640px;background:#fff;border-radius:8px;padding:20px 24px">
      <tr><td>
        <div style="font-size:20px;font-weight:700">📋 ${esc(subject(items))}</div>
        <div style="font-size:14px;color:#6b7280;margin-top:4px">${esc(sub.name ?? sub.email)} · ${new Date(now).toLocaleDateString('pl-PL', { timeZone: 'Europe/Warsaw' })}</div>
      </td></tr>
      ${cards}
      <tr><td style="padding-top:16px;font-size:12px;color:#9ca3af">
        Źródło: Biuletyn Zamówień Publicznych (ezamowienia.gov.pl). Zawsze sprawdź pełną treść ogłoszenia i dokumenty przed złożeniem oferty.<br>
        ${links
          ? `<a href="${esc(links.settings)}" style="color:#6b7280">Zmień branże i regiony</a> · <a href="${esc(links.unsubscribe)}" style="color:#6b7280">Wypisz się</a>`
          : 'Chcesz zmienić filtry? Odpowiedz na tego maila.'}
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}
