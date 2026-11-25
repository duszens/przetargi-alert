import { randomBytes } from 'node:crypto';
import type { Db } from './db.ts';
import { prefsToFilters, type SubscriptionPrefs } from './industries.ts';
import type { Subscriber } from './types.ts';

export const PLANS = {
  start: { name: 'Start', price: 49, profiles: 1 },
  firma: { name: 'Firma', price: 99, profiles: 3 },
  pro: { name: 'Pro', price: 199, profiles: 10 },
} as const;
export type PlanId = keyof typeof PLANS;
export const TRIAL_DAYS = 14;

export type Status = 'pending' | 'active' | 'unsubscribed';

export interface SubscriberRow {
  id: string;
  email: string;
  company: string;
  nip: string | null;
  phone: string | null;
  plan: PlanId;
  prefs: SubscriptionPrefs;
  status: Status;
  token: string;
  created_at: string;
  confirmed_at: string | null;
  trial_until: string | null;
  paid_until: string | null;
  consent_terms_at: string;
  consent_ip: string | null;
}

export function migrateSubscribers(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS subscribers (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      company TEXT NOT NULL,
      nip TEXT,
      phone TEXT,
      plan TEXT NOT NULL,
      prefs TEXT NOT NULL,            -- JSON SubscriptionPrefs
      status TEXT NOT NULL,           -- pending | active | unsubscribed
      token TEXT NOT NULL UNIQUE,     -- sekret do linków: potwierdź / ustawienia / wypisz
      created_at TEXT NOT NULL,
      confirmed_at TEXT,
      trial_until TEXT,
      paid_until TEXT,
      consent_terms_at TEXT NOT NULL, -- akceptacja regulaminu i polityki prywatności
      consent_ip TEXT
    );
  `);
}

const newToken = () => randomBytes(24).toString('base64url');
const newId = () => 'sub_' + randomBytes(8).toString('hex');

interface Raw extends Omit<SubscriberRow, 'prefs'> { prefs: string }
const parse = (r: Raw | undefined): SubscriberRow | undefined => (r ? { ...r, prefs: JSON.parse(r.prefs) } : undefined);

export function findByToken(db: Db, token: string) {
  return parse(db.prepare('SELECT * FROM subscribers WHERE token = ?').get(token) as Raw | undefined);
}
export function findByEmail(db: Db, email: string) {
  return parse(db.prepare('SELECT * FROM subscribers WHERE email = ?').get(email) as Raw | undefined);
}

export interface NewSubscriber {
  email: string; company: string; nip?: string | null; phone?: string | null; plan: PlanId; prefs: SubscriptionPrefs; ip?: string | null;
}

/**
 * Zapis z formularza. Jeśli e-mail już istnieje i nie jest aktywny — odświeżamy dane i token
 * (ktoś zapisuje się ponownie). Aktywnego konta nie nadpisujemy z formularza publicznego.
 */
export function createPending(db: Db, s: NewSubscriber): { row: SubscriberRow; existedActive: boolean } {
  const existing = findByEmail(db, s.email);
  if (existing?.status === 'active') return { row: existing, existedActive: true };
  const now = new Date().toISOString();
  const token = newToken();
  if (existing) {
    db.prepare(`UPDATE subscribers SET company=?, nip=?, phone=?, plan=?, prefs=?, status='pending', token=?, consent_terms_at=?, consent_ip=? WHERE id=?`)
      .run(s.company, s.nip ?? null, s.phone ?? null, s.plan, JSON.stringify(s.prefs), token, now, s.ip ?? null, existing.id);
    return { row: findByToken(db, token)!, existedActive: false };
  }
  db.prepare(`INSERT INTO subscribers (id,email,company,nip,phone,plan,prefs,status,token,created_at,consent_terms_at,consent_ip)
              VALUES (?,?,?,?,?,?,?,'pending',?,?,?,?)`)
    .run(newId(), s.email, s.company, s.nip ?? null, s.phone ?? null, s.plan, JSON.stringify(s.prefs), token, now, now, s.ip ?? null);
  return { row: findByToken(db, token)!, existedActive: false };
}

export function confirm(db: Db, token: string): SubscriberRow | undefined {
  const row = findByToken(db, token);
  if (!row) return undefined;
  if (row.status !== 'active') {
    const now = new Date();
    const trial = row.trial_until ?? new Date(now.getTime() + TRIAL_DAYS * 86_400_000).toISOString();
    db.prepare(`UPDATE subscribers SET status='active', confirmed_at=COALESCE(confirmed_at, ?), trial_until=? WHERE id=?`)
      .run(now.toISOString(), trial, row.id);
  }
  return findByToken(db, token);
}

export function unsubscribe(db: Db, token: string): SubscriberRow | undefined {
  const row = findByToken(db, token);
  if (row) db.prepare(`UPDATE subscribers SET status='unsubscribed' WHERE id=?`).run(row.id);
  return row && findByToken(db, token);
}

export function updatePrefs(db: Db, token: string, prefs: SubscriptionPrefs, company?: string) {
  const row = findByToken(db, token);
  if (!row) return undefined;
  db.prepare('UPDATE subscribers SET prefs=?, company=COALESCE(?, company) WHERE id=?').run(JSON.stringify(prefs), company ?? null, row.id);
  return findByToken(db, token);
}

/** Czy klient powinien dostawać maile: aktywny i (w okresie próbnym albo opłacony). */
export function isEntitled(r: SubscriberRow, now = Date.now()) {
  if (r.status !== 'active') return false;
  const until = Math.max(Date.parse(r.trial_until ?? '') || 0, Date.parse(r.paid_until ?? '') || 0);
  return until > now;
}

export function activeSubscribers(db: Db): (Subscriber & { token: string; row: SubscriberRow })[] {
  const rows = (db.prepare(`SELECT * FROM subscribers WHERE status='active'`).all() as unknown as Raw[]).map((r) => parse(r)!);
  return rows.filter((r) => isEntitled(r)).map((r) => ({
    id: r.id, email: r.email, name: r.company, active: true, filters: prefsToFilters(r.prefs), token: r.token, row: r,
  }));
}

export function stats(db: Db) {
  const q = (sql: string, ...p: string[]) => (db.prepare(sql).get(...p) as { n: number }).n;
  return {
    subscribers: q(`SELECT count(*) n FROM subscribers WHERE status='active'`),
    pending: q(`SELECT count(*) n FROM subscribers WHERE status='pending'`),
  };
}

/** Usuwa zapisy niepotwierdzone przez 30 dni (obiecane w polityce prywatności). */
export function purgeStalePending(db: Db, days = 30) {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  return Number(db.prepare(`DELETE FROM subscribers WHERE status='pending' AND confirmed_at IS NULL AND created_at < ?`).run(cutoff).changes);
}
