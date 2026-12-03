import { MONEY_FACTOR, normalizeDigits, parseMoney, toDecimalString } from '@/core/money/money';

/**
 * The remittance desk's reference sheet: for each country the office deals
 * with, what its currency is worth against the currencies remittances come in,
 * sending and receiving, and each way of sending and receiving with its fee,
 * limits, time and what the customer must bring.
 *
 * Plain functions, safe in the browser: the page's calculator works from them
 * as the teller types, and the server checks what the manager saves with them.
 *
 * A rate is how many of the country's currency one of the base currency buys —
 * 1 USD = 48.5 EGP — the same way round for every country and base, so the
 * figures the manager types read as the market quotes them.
 */

export const BASES = ['ILS', 'USD', 'JOD', 'EUR'] as const;
export type Base = (typeof BASES)[number];

export const BASE_NAMES: Record<Base, string> = {
  ILS: 'شيكل',
  USD: 'دولار',
  JOD: 'دينار',
  EUR: 'يورو',
};

export const BASE_SYMBOLS: Record<Base, string> = { ILS: '₪', USD: '$', JOD: 'JD', EUR: '€' };

export const DIRECTIONS = ['SEND', 'RECEIVE'] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const METHOD_KINDS = ['WESTERN', 'MONEYGRAM', 'RIA', 'BANK', 'WALLET', 'CASH', 'OTHER'] as const;
export type MethodKind = (typeof METHOD_KINDS)[number];

export const METHOD_NAMES: Record<MethodKind, string> = {
  WESTERN: 'ويسترن يونيون',
  MONEYGRAM: 'موني غرام',
  RIA: 'ريا',
  BANK: 'تحويل بنكي',
  WALLET: 'محفظة إلكترونية',
  CASH: 'تسليم نقدي عبر وكيل',
  OTHER: 'طريقة أخرى',
};

export const FEE_KINDS = ['FLAT', 'PERCENT'] as const;
export type FeeKind = (typeof FEE_KINDS)[number];

/** The way a method can be used: to send out, to receive in, or both. */
export const METHOD_WAYS = ['SEND', 'RECEIVE', 'BOTH'] as const;
export type MethodWay = (typeof METHOD_WAYS)[number];

export interface RatePair {
  /** Typed as the manager wrote them; blank for not priced. */
  send: string;
  receive: string;
}

export type Rates = Record<Base, RatePair>;

export interface Method {
  id: string;
  kind: MethodKind;
  /** The name shown; for OTHER the manager's own, otherwise may refine the kind («ويسترن — فوري»). */
  name: string;
  way: MethodWay;
  active: boolean;
  feeKind: FeeKind;
  fee: string;
  /** The currency a flat fee is in: a base, or LOCAL for the country's own. */
  feeCurrency: string;
  min: string;
  max: string;
  /** The currency the limits are in: a base, or LOCAL. */
  limitCurrency: string;
  duration: string;
  requirements: string;
  notes: string;
}

export const LOCAL = 'LOCAL';

const UNIT = MONEY_FACTOR;

/**
 * A figure as typed, made plain: Arabic digits, the Arabic decimal mark, and a
 * comma used as the decimal point — «3,75» is three and three quarters, not
 * 375; a comma before exactly three digits stays a thousands mark.
 */
function plainFigure(value: string): string {
  let text = normalizeDigits(value).replace(/٫/g, '.').replace(/[٬\s]/g, '').trim();
  if (/^\d+,(\d{1,2}|\d{4,8})$/.test(text)) text = text.replace(',', '.');
  return text.replace(/,/g, '');
}

/** Ten whole digits at most: past about 92 billion the money type overflows. */
const FIGURE = /^\d{1,10}(\.\d{1,8})?$/;

/** A typed figure as money, or null when it is blank, not a positive number, or too large. */
export function figure(value: string | null | undefined): bigint | null {
  const plain = plainFigure(String(value ?? ''));
  if (!FIGURE.test(plain)) return null;
  try {
    const parsed = parseMoney(plain);
    return parsed > 0n ? parsed : null;
  } catch {
    return null;
  }
}

/** A figure kept as typed, with the digits made plain; '' for anything that is not one. */
function cleanFigure(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = plainFigure(String(value));
  return FIGURE.test(text) ? text : '';
}

/**
 * The rates as the arithmetic reads them: the country's own currency, when it
 * is one of the bases, at one for one — Jordan's dinar against the dinar — so a
 * fee or a limit written in it counts rather than being dropped as unpriced.
 */
export function ratesFor(rates: Rates, currency: string): Rates {
  if (!BASES.includes(currency as Base)) return rates;
  return { ...rates, [currency]: { send: '1', receive: '1' } };
}

const cleanText = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

const oneOf = <T extends string>(list: readonly T[], value: unknown, fallback: T): T =>
  list.includes(value as T) ? (value as T) : fallback;

const currencyOf = (value: unknown) =>
  value === LOCAL || BASES.includes(value as Base) ? (value as string) : LOCAL;

export const emptyRates = (): Rates =>
  Object.fromEntries(BASES.map((base) => [base, { send: '', receive: '' }])) as Rates;

/** Rates as saved, from whatever came in: unknown bases dropped, figures made plain. */
export function cleanRates(raw: unknown): Rates {
  const rates = emptyRates();
  if (!raw || typeof raw !== 'object') return rates;
  for (const base of BASES) {
    const pair = (raw as Record<string, unknown>)[base];
    if (!pair || typeof pair !== 'object') continue;
    rates[base] = {
      send: cleanFigure((pair as Record<string, unknown>).send),
      receive: cleanFigure((pair as Record<string, unknown>).receive),
    };
  }
  return rates;
}

let counter = 0;
export const newMethodId = () => `m${Date.now().toString(36)}${(counter++).toString(36)}`;

export function blankMethod(kind: MethodKind = 'WESTERN'): Method {
  return {
    id: newMethodId(),
    kind,
    name: kind === 'OTHER' ? '' : METHOD_NAMES[kind],
    way: 'BOTH',
    active: true,
    feeKind: 'FLAT',
    fee: '',
    feeCurrency: 'ILS',
    min: '',
    max: '',
    limitCurrency: 'ILS',
    duration: '',
    requirements: '',
    notes: '',
  };
}

/** Methods as saved: at most 20, each with a name, the rest made safe. */
export function cleanMethods(raw: unknown): Method[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const methods: Method[] = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const kind = oneOf(METHOD_KINDS, row.kind, 'OTHER');
    const name = cleanText(row.name, 60) || (kind === 'OTHER' ? '' : METHOD_NAMES[kind]);
    if (!name) continue;
    let id = cleanText(row.id, 40) || newMethodId();
    if (seen.has(id)) id = newMethodId();
    seen.add(id);
    const feeKind = oneOf(FEE_KINDS, row.feeKind, 'FLAT');
    let fee = cleanFigure(row.fee);
    // A percent over a hundred is a typing slip, not a price.
    if (feeKind === 'PERCENT' && fee && Number(fee) >= 100) fee = '';
    methods.push({
      id,
      kind,
      name,
      way: oneOf(METHOD_WAYS, row.way, 'BOTH'),
      active: row.active !== false,
      feeKind,
      fee,
      feeCurrency: currencyOf(row.feeCurrency),
      min: cleanFigure(row.min),
      max: cleanFigure(row.max),
      limitCurrency: currencyOf(row.limitCurrency),
      duration: cleanText(row.duration, 80),
      requirements: cleanText(row.requirements, 400),
      notes: cleanText(row.notes, 600),
    });
  }
  return methods;
}

export const methodServes = (method: Method, direction: Direction) =>
  method.way === 'BOTH' || method.way === direction;

/** Reads a stored JSON column, or the fallback when it is empty or broken. */
export function readJson<T>(text: string | null | undefined, clean: (raw: unknown) => T): T {
  try {
    return clean(text ? JSON.parse(text) : null);
  } catch {
    return clean(null);
  }
}

// ---------------------------------------------------------------------------
// Arithmetic
// ---------------------------------------------------------------------------

const mul = (a: bigint, b: bigint) => (a * b) / UNIT;
const div = (a: bigint, b: bigint) => (a * UNIT) / b;

/** Rounds up to the given number of decimals. */
function roundUp(value: bigint, decimals: number): bigint {
  const step = 10n ** BigInt(8 - decimals);
  return ((value + step - 1n) / step) * step;
}

/** Rounds down to the given number of decimals. */
function roundDown(value: bigint, decimals: number): bigint {
  const step = 10n ** BigInt(8 - decimals);
  return (value / step) * step;
}

/** The rate for one way, or null when that base is not priced that way. */
export function rateFor(rates: Rates, base: Base, direction: Direction): bigint | null {
  return figure(direction === 'SEND' ? rates[base].send : rates[base].receive);
}

/**
 * An amount in one currency as another, through the country's own currency:
 * the sheet's own prices, so a fee written in dollars reads right in shekels.
 * Null when a rate it needs is missing.
 */
export function convert(
  amount: bigint,
  from: string,
  to: string,
  rates: Rates,
  direction: Direction,
): bigint | null {
  if (from === to) return amount;
  let local = amount;
  if (from !== LOCAL) {
    const rate = rateFor(rates, from as Base, direction);
    if (rate === null) return null;
    local = mul(amount, rate);
  }
  if (to === LOCAL) return local;
  const rate = rateFor(rates, to as Base, direction);
  if (rate === null) return null;
  return div(local, rate);
}

export interface Quote {
  direction: Direction;
  base: Base;
  rate: bigint;
  /** The base-currency side before the fee: what is sent, or what the notice is worth. */
  baseAmount: bigint;
  /** The country's-currency side: what the beneficiary gets, or what arrived. */
  localAmount: bigint;
  fee: bigint;
  /** SEND: what the customer pays. RECEIVE: what the customer is handed. */
  total: bigint;
  /** Limits broken, as words for the teller. */
  warnings: string[];
}

export interface QuoteInput {
  rates: Rates;
  method: Method | null;
  direction: Direction;
  base: Base;
  /** The figure typed, and which side it is: the base currency or the country's own. */
  amount: bigint;
  side: 'BASE' | 'LOCAL';
  /** Display decimals of the base and the local currency. */
  baseDecimals?: number;
  localDecimals?: number;
}

/** The fee a method charges on an amount in the base currency. */
function feeOn(method: Method | null, amount: bigint, base: Base, rates: Rates, direction: Direction): bigint | null {
  if (!method) return 0n;
  const fee = figure(method.fee);
  if (fee === null) return 0n;
  if (method.feeKind === 'PERCENT') return mul(amount, fee) / 100n;
  return convert(fee, method.feeCurrency, base, rates, direction);
}

/**
 * What a remittance comes to, either way round.
 *
 * SEND — the customer pays the base currency and the beneficiary is paid the
 * country's: typed in the base, the beneficiary gets it at the rate; typed in
 * the country's currency, the base it takes is rounded up, so the beneficiary
 * is never paid short. The fee is on top.
 *
 * RECEIVE — a remittance arrives in the country's currency and is paid out here
 * in the base: rounded down, less the fee.
 */
export function quote(input: QuoteInput): Quote | null {
  const { rates, method, direction, base, amount, side } = input;
  const baseDecimals = input.baseDecimals ?? 2;
  const localDecimals = input.localDecimals ?? 2;
  const rate = rateFor(rates, base, direction);
  if (rate === null || amount <= 0n) return null;

  let baseAmount: bigint;
  let localAmount: bigint;
  if (side === 'BASE') {
    baseAmount = amount;
    localAmount = direction === 'SEND' ? roundDown(mul(amount, rate), localDecimals) : mul(amount, rate);
  } else {
    localAmount = amount;
    baseAmount =
      direction === 'SEND' ? roundUp(div(amount, rate), baseDecimals) : roundDown(div(amount, rate), baseDecimals);
  }

  const rawFee = feeOn(method, baseAmount, base, rates, direction);
  const fee = rawFee === null ? 0n : roundUp(rawFee, baseDecimals);
  const total = direction === 'SEND' ? baseAmount + fee : baseAmount - fee;

  const warnings: string[] = [];
  if (rawFee === null) warnings.push('عمولة الطريقة بعملة غير مسعّرة هنا — لم تُحسب');
  if (direction === 'RECEIVE' && total <= 0n) warnings.push('العمولة أكبر من قيمة الحوالة');
  if (method) {
    const min = figure(method.min);
    const max = figure(method.max);
    const unit = method.limitCurrency;
    const measured = unit === LOCAL ? localAmount : convert(baseAmount, base, unit, rates, direction);
    if (measured !== null) {
      const name = unit === LOCAL ? '' : ` ${BASE_NAMES[unit as Base] ?? unit}`;
      if (min !== null && measured < min) warnings.push(`أقل من الحد الأدنى للطريقة (${plain(min)}${name})`);
      if (max !== null && measured > max) warnings.push(`أكثر من الحد الأعلى للطريقة (${plain(max)}${name})`);
    }
  }

  return { direction, base, rate, baseAmount, localAmount, fee, total, warnings };
}

/** A figure for reading: no trailing zeros past the point. */
export function plain(value: bigint, decimals = 8): string {
  const text = toDecimalString(value, decimals);
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

/** One of the base currency in the country's, and the other way round, as words. */
export function inverseOf(value: string): string | null {
  const rate = figure(value);
  if (rate === null) return null;
  const inverse = div(UNIT, rate);
  // A currency of thousands to the unit needs all eight places to show at all.
  if (inverse === 0n) return '< 0.00000001';
  return plain(inverse, inverse >= UNIT ? 4 : inverse >= 10_000n ? 6 : 8);
}

/**
 * Rates that would lose money: the office pays out more of the country's
 * currency on a remittance it sends than it takes in on one it receives.
 */
export function upsideDown(pair: RatePair): boolean {
  const send = figure(pair.send);
  const receive = figure(pair.receive);
  return send !== null && receive !== null && send > receive;
}

/** The text the teller copies to the customer: what it comes to, no internals. */
export function quoteText(
  q: Quote,
  country: { nameAr: string; currencyAr: string },
  method: Method | null,
  baseDecimals = 2,
  localDecimals = 2,
): string {
  const base = BASE_NAMES[q.base];
  const lines: string[] = [];
  if (q.direction === 'SEND') {
    lines.push(`حوالة إلى ${country.nameAr}${method ? ` عبر ${method.name}` : ''}`);
    lines.push(`يستلم المستفيد: ${fmt(q.localAmount, localDecimals)} ${country.currencyAr}`);
    lines.push(`المبلغ: ${fmt(q.baseAmount, baseDecimals)} ${base}`);
    if (q.fee > 0n) lines.push(`العمولة: ${fmt(q.fee, baseDecimals)} ${base}`);
    lines.push(`المطلوب دفعه: ${fmt(q.total, baseDecimals)} ${base}`);
  } else {
    lines.push(`حوالة واردة من ${country.nameAr}${method ? ` عبر ${method.name}` : ''}`);
    lines.push(`قيمة الحوالة: ${fmt(q.localAmount, localDecimals)} ${country.currencyAr}`);
    if (q.fee > 0n) lines.push(`العمولة: ${fmt(q.fee, baseDecimals)} ${base}`);
    lines.push(`تستلم: ${fmt(q.total, baseDecimals)} ${base}`);
  }
  if (method?.duration) lines.push(`مدة الوصول: ${method.duration}`);
  if (method?.requirements) lines.push(`المطلوب: ${method.requirements}`);
  return lines.join('\n');
}

/** A figure with thousands grouped. */
export function fmt(value: bigint, decimals = 2): string {
  const [whole, fraction] = toDecimalString(value, decimals).split('.');
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction && /[1-9]/.test(fraction) ? `${grouped}.${fraction}` : grouped;
}
