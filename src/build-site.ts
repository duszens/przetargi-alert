import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';
import { INDUSTRIES } from './industries.ts';
import { ORDER_TYPES, PROVINCES } from './provinces.ts';
import { PLANS, TRIAL_DAYS } from './subscribers.ts';

/**
 * Buduje gotową stronę dla hostingu PHP (seohost) do katalogu dist/:
 *  - strony z web/ z wstawionymi danymi firmy,
 *  - backend PHP z php/ (api.php, .htaccess, _app/),
 *  - _app/meta.json (branże, województwa, plany — jedno źródło prawdy w kodzie TS),
 *  - _app/config.php z sekretami (SMTP, API_TOKEN) — tylko na serwer, nigdy do repo.
 * Użycie: npm run build:site [-- --out katalog]
 */
const i = process.argv.indexOf('--out');
const OUT = i > 0 ? process.argv[i + 1] : 'dist';

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const fill = (html: string) => html
  .replaceAll('{{COMPANY_NAME}}', config.company.name)
  .replaceAll('{{COMPANY_ADDRESS}}', config.company.address)
  .replaceAll('{{COMPANY_NIP}}', config.company.nip)
  .replaceAll('{{CONTACT_EMAIL}}', config.company.email)
  .replaceAll('{{SITE_URL}}', config.siteUrl)
  .replaceAll('{{TRIAL_DAYS}}', String(TRIAL_DAYS));

for (const f of readdirSync('web')) {
  const src = join('web', f);
  if (f.endsWith('.html')) writeFileSync(join(OUT, f), fill(readFileSync(src, 'utf8')));
  else cpSync(src, join(OUT, f), { recursive: true });
}
cpSync('php', OUT, { recursive: true });

writeFileSync(join(OUT, '_app/meta.json'), JSON.stringify({
  industries: INDUSTRIES, provinces: PROVINCES, orderTypes: ORDER_TYPES, plans: PLANS, trialDays: TRIAL_DAYS,
}, null, 1));

const php = {
  site_url: config.siteUrl,
  api_token: config.apiToken,
  data_dir: config.remoteDataDir,
  mail_from: config.mailFrom,
  smtp: config.smtp,
  company: config.company,
  mail_out_dir: process.env.MAIL_OUT_DIR ?? '',
};
const json = JSON.stringify(php, null, 1);
if (json.includes('\nJSON')) throw new Error('Nieobsługiwana wartość w konfiguracji');
writeFileSync(join(OUT, '_app/config.php'), `<?php\n// Wygenerowane przez npm run build:site — nie edytuj, nie commituj.\nreturn json_decode(<<<'JSON'\n${json}\nJSON, true, 512, JSON_THROW_ON_ERROR);\n`);

const warn: string[] = [];
if (config.apiToken.length < 24) warn.push('API_TOKEN (min. 24 znaki) — bez niego GitHub Actions nie połączy się z backendem');
if (!config.smtp.host) warn.push('SMTP_HOST — maile z formularza pójdą przez mail() hostingu');
if (config.company.name.startsWith('[')) warn.push('COMPANY_NAME / COMPANY_ADDRESS / COMPANY_NIP / CONTACT_EMAIL — na stronie zostaną znaczniki [uzupełnij]');
if (config.siteUrl.includes('localhost')) warn.push('SITE_URL — linki w mailach wskażą na localhost');
console.log(`Zbudowano ${OUT}/`);
for (const w of warn) console.log(`  ! brak ${w}`);
