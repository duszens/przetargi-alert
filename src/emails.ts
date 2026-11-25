import { config } from './config.ts';
import { PLANS, TRIAL_DAYS, type SubscriberRow } from './subscribers.ts';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function layout(title: string, body: string) {
  return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>${esc(title)}</title></head>
<body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#111827">
<table role="presentation" width="100%"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#fff;border-radius:8px;padding:24px">
<tr><td style="font-size:15px;line-height:1.6">
<div style="font-weight:700;font-size:18px;margin-bottom:12px">Przetargi Alert</div>
${body}
<p style="font-size:12px;color:#9ca3af;margin-top:24px">${esc(config.company.name)} · ${esc(config.company.address)} · NIP ${esc(config.company.nip)}<br>
Kontakt: ${esc(config.company.email)}</p>
</td></tr></table></td></tr></table></body></html>`;
}

const button = (href: string, label: string) =>
  `<p style="margin:20px 0"><a href="${esc(href)}" style="background:#0f5132;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:700">${esc(label)}</a></p>`;

export function confirmEmail(r: SubscriberRow) {
  const url = `${config.siteUrl}/potwierdz?t=${r.token}`;
  return {
    subject: 'Potwierdź zapis do Przetargi Alert',
    html: layout('Potwierdź zapis', `
      <p>Dzień dobry,</p>
      <p>ktoś (mamy nadzieję, że Pan/Pani) zapisał adres <b>${esc(r.email)}</b> firmy <b>${esc(r.company)}</b> do codziennych alertów o przetargach.</p>
      <p>Kliknij, aby potwierdzić i rozpocząć <b>${TRIAL_DAYS}-dniowy bezpłatny okres próbny</b> planu ${esc(PLANS[r.plan].name)}:</p>
      ${button(url, 'Potwierdzam zapis')}
      <p style="font-size:13px;color:#6b7280">Jeśli to nie Ty — zignoruj tę wiadomość. Bez potwierdzenia nie wyślemy niczego więcej.</p>`),
  };
}

export function welcomeEmail(r: SubscriberRow, firstMatches: number) {
  return {
    subject: 'Gotowe — alerty o przetargach są aktywne',
    html: layout('Alerty aktywne', `
      <p>Dziękujemy za potwierdzenie! Od teraz w dni robocze rano i po południu wysyłamy nowe przetargi dopasowane do Twojej firmy.</p>
      <p>${firstMatches
        ? `W osobnym mailu wysłaliśmy <b>${firstMatches}</b> pasujących przetargów z ostatnich 7 dni.`
        : 'W ostatnich 7 dniach nie było przetargów pasujących do filtrów — pierwszy alert przyjdzie, gdy tylko się pojawią. Warto dodać więcej słów kluczowych lub regionów.'}</p>
      <p>Okres próbny trwa do <b>${new Date(r.trial_until!).toLocaleDateString('pl-PL')}</b>. Przed jego końcem napiszemy, jak przedłużyć dostęp — nic nie pobieramy automatycznie.</p>
      ${button(`${config.siteUrl}/ustawienia?t=${r.token}`, 'Zmień branże i regiony')}`),
  };
}
