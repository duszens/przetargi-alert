import { INDUSTRIES, type SubscriptionPrefs } from './industries.ts';
import { PROVINCES } from './provinces.ts';
import { PLANS, type PlanId } from './subscribers.ts';

export class ValidationError extends Error {
  fields: Record<string, string>;
  constructor(fields: Record<string, string>) {
    super('Popraw zaznaczone pola');
    this.fields = fields;
  }
}

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v: unknown, max = 30) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').map((x: string) => x.trim()).filter(Boolean).slice(0, max) : []);
/** „dach, elewacja; docieplenie” → ['dach','elewacja','docieplenie'] */
const words = (v: unknown) =>
  (Array.isArray(v) ? v.join(',') : str(v, 1000)).split(/[,;\n]/).map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 3).slice(0, 30);

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 254;

/** Suma kontrolna NIP (wagi 6,5,7,2,3,4,5,6,7). */
export function isNip(raw: string) {
  const d = raw.replace(/[\s-]/g, '');
  if (!/^\d{10}$/.test(d)) return false;
  const w = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const sum = w.reduce((s, x, i) => s + x * Number(d[i]), 0) % 11;
  return sum !== 10 && sum === Number(d[9]);
}

export function parsePrefs(b: Record<string, unknown>, errors: Record<string, string>): SubscriptionPrefs {
  const industries = list(b.industries).filter((id) => INDUSTRIES.some((i) => i.id === id));
  const provinces = list(b.provinces).filter((p) => p in PROVINCES);
  const orderTypes = list(b.orderTypes).filter((o) => ['Works', 'Delivery', 'Services'].includes(o));
  const keywords = words(b.keywords);
  const excludeKeywords = words(b.excludeKeywords);
  const minDays = Math.max(0, Math.min(30, Number(b.minDaysToDeadline ?? 3) || 0));
  if (!industries.length && !keywords.length) errors.industries = 'Wybierz co najmniej jedną branżę albo wpisz słowa kluczowe';
  return { industries, provinces, orderTypes, keywords, excludeKeywords, minDaysToDeadline: minDays };
}

export function parseSignup(b: Record<string, unknown>) {
  const errors: Record<string, string> = {};
  const email = str(b.email, 254).toLowerCase();
  const company = str(b.company, 120);
  const nip = str(b.nip, 20);
  const phone = str(b.phone, 30);
  const plan = str(b.plan, 10) as PlanId;
  if (!isEmail(email)) errors.email = 'Podaj poprawny adres e-mail';
  if (company.length < 2) errors.company = 'Podaj nazwę firmy';
  if (nip && !isNip(nip)) errors.nip = 'Nieprawidłowy NIP (sprawdź cyfry)';
  if (phone && !/^[+\d\s()-]{7,20}$/.test(phone)) errors.phone = 'Nieprawidłowy numer telefonu';
  if (!(plan in PLANS)) errors.plan = 'Wybierz plan';
  if (b.terms !== true) errors.terms = 'Wymagana akceptacja regulaminu i polityki prywatności';
  const prefs = parsePrefs(b, errors);
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { email, company, nip: nip ? nip.replace(/[\s-]/g, '') : null, phone: phone || null, plan, prefs };
}
