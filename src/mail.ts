import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';

/** Wysyła maila przez SMTP; bez konfiguracji SMTP zapisuje go do out/ (podgląd w przeglądarce). */
export async function sendMail(to: string, subject: string, html: string): Promise<string> {
  if (!config.smtp.host) {
    const dir = process.env.MAIL_OUT_DIR || 'out';
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${new Date().toISOString().slice(0, 10)}-${to.replace(/[^a-z0-9]+/gi, '_')}-${Date.now()}.html`);
    writeFileSync(file, html);
    return `zapisano ${file} (brak SMTP_HOST)`;
  }
  const { createTransport } = await import('nodemailer');
  const transport = createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.port === 465,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  await transport.sendMail({ from: config.mailFrom, to, subject, html });
  return `wysłano do ${to}`;
}
