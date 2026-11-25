export type OrderType = 'Works' | 'Delivery' | 'Services';

/** Ogłoszenie o zamówieniu w postaci, w jakiej trzymamy je w bazie. */
export interface Notice {
  noticeNumber: string;
  objectId: string;
  publicationDate: string; // ISO
  deadline: string | null; // termin składania ofert, ISO
  orderType: string;
  title: string;
  cpv: string[]; // 8-cyfrowe kody CPV
  cpvLabel: string;
  buyer: string;
  city: string;
  province: string;
  belowEu: boolean;
  value: string | null; // wartość zamówienia, jeśli zamawiający ją podał
  procedureUrl: string | null; // strona postępowania (platforma zakupowa)
}

export interface Filters {
  provinces?: string[];
  orderTypes?: string[];
  cpvPrefixes?: string[];
  keywords?: string[];
  excludeKeywords?: string[];
  minDaysToDeadline?: number;
}

export interface Subscriber {
  id: string;
  email: string;
  name?: string;
  active?: boolean;
  filters: Filters;
}
