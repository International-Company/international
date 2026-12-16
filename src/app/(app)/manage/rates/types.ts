export type Channel = 'CASH' | 'BROKER';
export const CHANNELS: Channel[] = ['CASH', 'BROKER'];

export interface Author {
  fullNameEn: string;
  fullNameAr: string;
}

export interface BoardRow {
  id: string;
  baseCode: string;
  quoteCode: string;
  channel: Channel;
  buyRate: string;
  sellRate: string;
  effectiveFrom: string;
  createdBy: Author | null;
}

export interface HistoryRow {
  id: string;
  baseCode: string;
  quoteCode: string;
  channel: Channel;
  buyRate: string;
  sellRate: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  note: string | null;
  createdBy: Author | null;
}

export interface Coverage {
  pair: string;
  channel: Channel;
  from: string;
  to: string;
  rateId: string | null;
}

export interface CurrencyOption {
  code: string;
  nameEn: string;
  nameAr: string;
  decimals: number;
}
