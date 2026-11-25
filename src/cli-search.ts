import { noticeUrl } from './bzp.ts';
import { allSince, openDb } from './db.ts';
import { matchAll } from './match.ts';
import { provinceCode, PROVINCES } from './provinces.ts';
import type { Filters } from './types.ts';

/**
 * Szybkie wyszukiwanie w bazie — świetne na rozmowę sprzedażową:
 * „W zeszłym tygodniu w śląskim było 14 przetargów na dachy, o ilu Pan wiedział?”
 *
 *   npm run search -- dach termomoderniz --woj śląskie --typ Works --dni 7
 *   npm run search -- --cpv 72 --dni 3
 */
const args = process.argv.slice(2);
const f: Filters = { keywords: [], cpvPrefixes: [], provinces: [], orderTypes: [] };
let days = 7;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--woj') {
    const c = provinceCode(args[++i]);
    if (!c) throw new Error(`Nieznane województwo. Dostępne: ${Object.values(PROVINCES).join(', ')}`);
    f.provinces!.push(c);
  } else if (a === '--typ') f.orderTypes!.push(args[++i]);
  else if (a === '--cpv') f.cpvPrefixes!.push(args[++i]);
  else if (a === '--dni') days = Number(args[++i]);
  else f.keywords!.push(a);
}

const db = openDb();
const items = matchAll(allSince(db, new Date(Date.now() - days * 86_400_000).toISOString()), f);
console.log(`${items.length} przetargów z ostatnich ${days} dni:\n`);
for (const { notice: n, reasons } of items) {
  console.log(`• ${n.title.slice(0, 110)}`);
  console.log(`  ${n.buyer} (${n.city}) · oferty do ${n.deadline?.slice(0, 10) ?? '—'}${n.value ? ` · ${n.value}` : ''}`);
  console.log(`  ${reasons.join(', ')} · ${noticeUrl(n.objectId)}\n`);
}
