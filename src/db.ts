import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.ts';
import type { Notice } from './types.ts';

export function openDb(path = config.dbPath) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS notices (
      notice_number TEXT PRIMARY KEY,
      object_id TEXT NOT NULL,
      publication_date TEXT NOT NULL,
      deadline TEXT,
      order_type TEXT NOT NULL,
      title TEXT NOT NULL,
      cpv TEXT NOT NULL,          -- kody CPV oddzielone spacją
      cpv_label TEXT NOT NULL,
      buyer TEXT NOT NULL,
      city TEXT NOT NULL,
      province TEXT NOT NULL,
      below_eu INTEGER NOT NULL,
      value TEXT,
      procedure_url TEXT,
      fetched_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS notices_pub ON notices(publication_date);

    -- Co już wysłaliśmy komu (żeby nie dublować alertów)
    CREATE TABLE IF NOT EXISTS sent (
      subscriber_id TEXT NOT NULL,
      notice_number TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      PRIMARY KEY (subscriber_id, notice_number)
    );
  `);
  return db;
}

export type Db = ReturnType<typeof openDb>;

export function upsertNotices(db: Db, notices: Notice[]): number {
  const stmt = db.prepare(`
    INSERT INTO notices VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(notice_number) DO UPDATE SET
      deadline = excluded.deadline, value = excluded.value, procedure_url = excluded.procedure_url
  `);
  const now = new Date().toISOString();
  db.exec('BEGIN');
  for (const n of notices) {
    stmt.run(
      n.noticeNumber, n.objectId, n.publicationDate, n.deadline, n.orderType, n.title,
      n.cpv.join(' '), n.cpvLabel, n.buyer, n.city, n.province, n.belowEu ? 1 : 0,
      n.value, n.procedureUrl, now,
    );
  }
  db.exec('COMMIT');
  return notices.length;
}

interface Row {
  notice_number: string; object_id: string; publication_date: string; deadline: string | null;
  order_type: string; title: string; cpv: string; cpv_label: string; buyer: string; city: string;
  province: string; below_eu: number; value: string | null; procedure_url: string | null;
}

const fromRow = (r: Row): Notice => ({
  noticeNumber: r.notice_number,
  objectId: r.object_id,
  publicationDate: r.publication_date,
  deadline: r.deadline,
  orderType: r.order_type,
  title: r.title,
  cpv: r.cpv ? r.cpv.split(' ') : [],
  cpvLabel: r.cpv_label,
  buyer: r.buyer,
  city: r.city,
  province: r.province,
  belowEu: r.below_eu === 1,
  value: r.value,
  procedureUrl: r.procedure_url,
});

/** Ogłoszenia opublikowane od `sinceIso`, jeszcze niewysłane danemu klientowi. */
export function unsentSince(db: Db, subscriberId: string, sinceIso: string): Notice[] {
  const rows = db.prepare(`
    SELECT n.* FROM notices n
    WHERE n.publication_date >= ?
      AND NOT EXISTS (SELECT 1 FROM sent s WHERE s.subscriber_id = ? AND s.notice_number = n.notice_number)
    ORDER BY n.publication_date DESC
  `).all(sinceIso, subscriberId) as unknown as Row[];
  return rows.map(fromRow);
}

export function allSince(db: Db, sinceIso: string): Notice[] {
  const rows = db.prepare('SELECT * FROM notices WHERE publication_date >= ? ORDER BY publication_date DESC')
    .all(sinceIso) as unknown as Row[];
  return rows.map(fromRow);
}

export function markSent(db: Db, subscriberId: string, noticeNumbers: string[]) {
  const stmt = db.prepare('INSERT OR IGNORE INTO sent VALUES (?,?,?)');
  const now = new Date().toISOString();
  db.exec('BEGIN');
  for (const nn of noticeNumbers) stmt.run(subscriberId, nn, now);
  db.exec('COMMIT');
}
