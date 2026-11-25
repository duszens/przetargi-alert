import type { Filters } from './types.ts';

/**
 * Gotowe szablony branż (słowa kluczowe + prefiksy CPV), żeby klient nie musiał znać kodów CPV.
 * Klient wybiera 1+ branż w formularzu; filtry są łączone.
 */
export interface Industry {
  id: string;
  name: string;
  orderTypes?: string[];
  cpvPrefixes: string[];
  keywords: string[];
}

export const INDUSTRIES: Industry[] = [
  { id: 'budynki', name: 'Budowa i remonty budynków', orderTypes: ['Works'], cpvPrefixes: ['4521', '4540', '4545'], keywords: ['remont', 'przebudow', 'rozbudow', 'budowa budynk', 'modernizac'] },
  { id: 'dachy', name: 'Dachy i termomodernizacja', orderTypes: ['Works'], cpvPrefixes: ['45261', '45321', '45443'], keywords: ['dach', 'pokrycia', 'termomoderniz', 'docieplen', 'elewac'] },
  { id: 'drogi', name: 'Drogi, chodniki, parkingi', orderTypes: ['Works'], cpvPrefixes: ['45233', '45223'], keywords: ['drog', 'chodnik', 'nawierzchni', 'parking', 'kostki brukow'] },
  { id: 'instalacje', name: 'Instalacje elektryczne i sanitarne', cpvPrefixes: ['4531', '4533', '4535'], keywords: ['instalacj', 'oswietleni', 'wentylac', 'klimatyzac', 'fotowolta', 'pomp ciepla'] },
  { id: 'projektowanie', name: 'Projektowanie i nadzór', orderTypes: ['Services'], cpvPrefixes: ['712', '7132', '71247', '71520'], keywords: ['dokumentacji projektowej', 'nadzor inwestorski', 'projekt budowlan'] },
  { id: 'it-oprogramowanie', name: 'Oprogramowanie i usługi IT', cpvPrefixes: ['72', '48'], keywords: ['oprogramowani', 'system informatyczn', 'aplikacj', 'strony internetow', 'licencj'] },
  { id: 'it-sprzet', name: 'Sprzęt komputerowy i elektronika', orderTypes: ['Delivery'], cpvPrefixes: ['302', '3223', '3232'], keywords: ['komputer', 'laptop', 'serwer', 'monitor interaktywn', 'drukar'] },
  { id: 'sprzatanie', name: 'Sprzątanie, odpady, odśnieżanie', orderTypes: ['Services'], cpvPrefixes: ['9091', '905', '9061', '9062'], keywords: ['sprzatani', 'utrzymani czystosci', 'odpad', 'odsniezani', 'zimowe utrzymanie'] },
  { id: 'zielen', name: 'Tereny zielone i ogrody', cpvPrefixes: ['7731', '7734', '45112710'], keywords: ['zieleni', 'drzew', 'koszeni', 'nasadzen', 'pielegnacj'] },
  { id: 'zywnosc', name: 'Żywność i catering', cpvPrefixes: ['15', '5552', '5532'], keywords: ['zywnosc', 'posilk', 'catering', 'warzyw', 'miesa', 'wedlin', 'pieczyw', 'nabial'] },
  { id: 'transport', name: 'Transport i przewozy', orderTypes: ['Services'], cpvPrefixes: ['601', '6013', '6017'], keywords: ['przewoz', 'dowoz', 'transport'] },
  { id: 'meble', name: 'Meble i wyposażenie', orderTypes: ['Delivery'], cpvPrefixes: ['391', '3916'], keywords: ['mebl', 'krzesel', 'regal'] },
  { id: 'medyczne', name: 'Sprzęt medyczny i leki', orderTypes: ['Delivery'], cpvPrefixes: ['331', '336', '3314'], keywords: ['medyczn', 'lekow', 'odczynnik', 'jednorazow'] },
  { id: 'szkolenia', name: 'Szkolenia i edukacja', orderTypes: ['Services'], cpvPrefixes: ['805', '804', '8053'], keywords: ['szkoleni', 'kurs', 'warsztat', 'doradztw'] },
  { id: 'ochrona', name: 'Ochrona i monitoring', orderTypes: ['Services'], cpvPrefixes: ['7971', '7972', '3523'], keywords: ['ochrony fizycznej', 'ochrony osob i mienia', 'ochrona osob', 'monitoringu wizyjn', 'dozor'] },
  { id: 'paliwa-energia', name: 'Paliwa i energia', orderTypes: ['Delivery'], cpvPrefixes: ['091', '0931', '0932'], keywords: ['paliw', 'energii elektrycznej', 'gazu ziemnego', 'oleju napedowego'] },
];

export const industryById = (id: string) => INDUSTRIES.find((i) => i.id === id);

export interface SubscriptionPrefs {
  industries: string[];
  provinces: string[];
  orderTypes: string[];
  keywords: string[];
  excludeKeywords: string[];
  minDaysToDeadline: number;
}

/**
 * Zamienia wybory z formularza na filtry silnika dopasowań.
 * Rodzaj zamówienia z szablonu branży stosujemy tylko, gdy klient nic nie zaznaczył sam.
 */
export function prefsToFilters(p: SubscriptionPrefs): Filters {
  const inds = p.industries.map(industryById).filter((x): x is Industry => !!x);
  const cpv = new Set<string>(), kw = new Set<string>(p.keywords), ot = new Set<string>();
  for (const i of inds) {
    i.cpvPrefixes.forEach((c) => cpv.add(c));
    i.keywords.forEach((k) => kw.add(k));
    (i.orderTypes ?? ['Works', 'Delivery', 'Services']).forEach((o) => ot.add(o));
  }
  return {
    provinces: p.provinces,
    orderTypes: p.orderTypes.length ? p.orderTypes : inds.length ? [...ot] : [],
    cpvPrefixes: [...cpv],
    keywords: [...kw],
    excludeKeywords: p.excludeKeywords,
    minDaysToDeadline: p.minDaysToDeadline,
  };
}
