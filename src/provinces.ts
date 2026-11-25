/** Kody województw używane przez BZP (organizationProvince). */
export const PROVINCES: Record<string, string> = {
  PL02: 'dolnośląskie',
  PL04: 'kujawsko-pomorskie',
  PL06: 'lubelskie',
  PL08: 'lubuskie',
  PL10: 'łódzkie',
  PL12: 'małopolskie',
  PL14: 'mazowieckie',
  PL16: 'opolskie',
  PL18: 'podkarpackie',
  PL20: 'podlaskie',
  PL22: 'pomorskie',
  PL24: 'śląskie',
  PL26: 'świętokrzyskie',
  PL28: 'warmińsko-mazurskie',
  PL30: 'wielkopolskie',
  PL32: 'zachodniopomorskie',
};

export const ORDER_TYPES: Record<string, string> = {
  Works: 'Roboty budowlane',
  Delivery: 'Dostawy',
  Services: 'Usługi',
};

/** Pozwala podać województwo kodem (PL24) albo nazwą (śląskie). */
export function provinceCode(input: string): string | undefined {
  const s = input.trim().toLowerCase();
  if (/^pl\d{2}$/.test(s)) return s.toUpperCase();
  return Object.entries(PROVINCES).find(([, n]) => n === s)?.[0];
}
