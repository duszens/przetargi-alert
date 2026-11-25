import { existsSync, readFileSync } from 'node:fs';

/** Minimalny loader .env (bez zależności). Zmienne środowiska mają pierwszeństwo. */
function loadEnv(path = '.env') {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
}
loadEnv();

const env = (k: string, d = '') => process.env[k] || d; // puste = nieustawione (GitHub Actions podaje '' dla brakujących)

export const config = {
  dbPath: env('DB_PATH', 'data/przetargi.db'),
  subscribersPath: env('SUBSCRIBERS_PATH', 'config/subscribers.json'),
  smtp: {
    host: env('SMTP_HOST'),
    port: Number(env('SMTP_PORT', '587')),
    user: env('SMTP_USER'),
    pass: env('SMTP_PASS'),
  },
  mailFrom: env('MAIL_FROM', 'Przetargi Alert <alerty@example.com>'),
  /** Publiczny adres strony — używany w linkach w mailach (potwierdź, ustawienia, wypisz). */
  siteUrl: env('SITE_URL', 'http://localhost:8790').replace(/\/$/, ''),
  /** Backend PHP na hostingu (np. https://domena.pl/api) i wspólny sekret do jego API wewnętrznego. */
  apiUrl: env('API_URL', `${env('SITE_URL', 'http://localhost:8790').replace(/\/$/, '')}/api`).replace(/\/$/, ''),
  apiToken: env('API_TOKEN'),
  /** Katalog bazy SQLite na hostingu (pusty = _app/data obok kodu PHP). */
  remoteDataDir: env('REMOTE_DATA_DIR'),
  port: Number(env('PORT', '8790')),
  host: env('HOST', '127.0.0.1'),
  /** Automatyczne pobieranie + wysyłka w serwerze (godziny czasu PL, dni robocze). Puste = wyłączone. */
  scheduleTimes: env('SCHEDULE_TIMES', '').split(',').map((s) => s.trim()).filter(Boolean),
  /** Dane sprzedawcy do regulaminu, polityki prywatności i stopki (wymagane przed startem!). */
  company: {
    name: env('COMPANY_NAME', '[uzupełnij: nazwa firmy]'),
    address: env('COMPANY_ADDRESS', '[uzupełnij: adres]'),
    nip: env('COMPANY_NIP', '[uzupełnij: NIP]'),
    email: env('CONTACT_EMAIL', 'kontakt@example.com'),
  },
};
