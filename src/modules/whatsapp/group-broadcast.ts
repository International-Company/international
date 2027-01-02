import { toDecimalString } from '@/core/money/money';
import { foldName } from './report-command';
import { currencyCodeOf, ANY_CHANNEL, type PriceSheet, type SheetRate } from './price-sheet';

/**
 * The words of a message to many groups, and of the bot's answer to a price
 * asked under it. Nothing here sends or reads the database: the prices come in
 * as the customer may see them, and words go out.
 */

export const BROADCAST_KINDS = ['PRICES', 'NOTICE'] as const;
export type BroadcastKind = (typeof BROADCAST_KINDS)[number];

export const GROUP_CATEGORIES = ['AGENTS', 'CUSTOMERS', 'OFFICE', 'OTHER'] as const;
export type GroupCategory = (typeof GROUP_CATEGORIES)[number];

/** The longest message WhatsApp is sent from here. */
export const MAX_BROADCAST_TEXT = 3000;

const NAMES: Record<string, string> = {
  USD: 'الدولار',
  ILS: 'الشيكل',
  JOD: 'الدينار',
  EGP: 'الجنيه',
  EUR: 'اليورو',
  USDT: 'USDT',
};
const nameOf = (code: string) => NAMES[code] ?? code;

const figure = (value: bigint) => toDecimalString(value, 4).replace(/\.?0+$/, '') || '0';

const channelName = (channel: string) =>
  channel === ANY_CHANNEL ? null : channel === 'CASH' ? 'نقداً' : 'تحويل بنكي';

/** «شراء 3.62 · بيع 3.65», the side the office does not trade left out. */
function sides(rate: SheetRate): string | null {
  const parts = [
    rate.buyRate > 0n ? `شراء ${figure(rate.buyRate)}` : null,
    rate.sellRate > 0n ? `بيع ${figure(rate.sellRate)}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** The rates of one pair, a line for each way of paying, under the pair's name. */
function pairBlock(rates: SheetRate[]): string[] {
  const first = rates[0]!;
  // Cash first: what most customers ask.
  const order = (channel: string) => (channel === 'CASH' ? 0 : channel === ANY_CHANNEL ? 1 : 2);
  const lines = [...rates]
    .sort((a, b) => order(a.channel) - order(b.channel))
    .map((rate) => {
      const said = sides(rate);
      if (!said) return null;
      const how = channelName(rate.channel);
      return how ? `${how}: ${said}` : said;
    })
    .filter((line): line is string => line !== null);
  if (lines.length === 0) return [];
  return [`*${nameOf(first.baseCode)} مقابل ${nameOf(first.quoteCode)}*`, ...lines];
}

/** The pairs in the order the office reads them: the dollar first, then the rest as they came. */
function pairs(rates: SheetRate[]): SheetRate[][] {
  const byPair = new Map<string, SheetRate[]>();
  for (const rate of rates) {
    const key = `${rate.baseCode}/${rate.quoteCode}`;
    byPair.set(key, [...(byPair.get(key) ?? []), rate]);
  }
  const rank = (code: string) => (code === 'USD' ? 0 : code === 'USDT' ? 2 : 1);
  return [...byPair.values()].sort((a, b) => rank(a[0]!.baseCode) - rank(b[0]!.baseCode));
}

function usdtLines(sheet: PriceSheet): string[] {
  const lines = [
    sheet.usdtForCashDollars > 0 ? `مقابل دولار نقدي: خصم ${sheet.usdtForCashDollars}%` : null,
    sheet.usdtForBankDollars > 0 ? `مقابل دولار بتحويل بنكي: خصم ${sheet.usdtForBankDollars}%` : null,
  ].filter((line): line is string => line !== null);
  return lines.length ? ['*USDT مقابل الدولار*', ...lines] : [];
}

function extraLines(sheet: PriceSheet): string[] {
  const rows = (sheet.extra ?? [])
    .map((row) => {
      const said = [row.buy ? `شراء ${row.buy}` : null, row.sell ? `بيع ${row.sell}` : null].filter(Boolean);
      return said.length ? `${row.item}: ${said.join(' · ')}` : null;
    })
    .filter((line): line is string => line !== null);
  return rows.length ? ['*أسعار أخرى*', ...rows] : [];
}

/** The day and the hour in the office's own time, as a customer reads them. */
export function officeMoment(at: Date): string {
  const day = at.toLocaleDateString('ar-EG-u-nu-latn', {
    timeZone: 'Asia/Hebron',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const hour = at.toLocaleTimeString('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', minute: '2-digit' });
  return `${day} · الساعة ${hour}`;
}

/**
 * Today's prices as one message for the groups: a block for each pair, with
 * a line for each way of paying. Null when the office has no price to show.
 */
export function composeBulletin(sheet: PriceSheet, office: string, at: Date): string | null {
  const blocks = [...pairs(sheet.rates).map(pairBlock), usdtLines(sheet), extraLines(sheet)].filter(
    (block) => block.length > 0,
  );
  if (blocks.length === 0) return null;
  const title = office.trim() ? `*نشرة أسعار ${office.trim()}*` : '*نشرة الأسعار*';
  return [
    title,
    officeMoment(at),
    '',
    blocks.map((block) => block.join('\n')).join('\n\n'),
    '',
    'الأسعار قابلة للتغيير خلال اليوم. للاستفسار والحجز راسلونا.',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// A price asked in a group
// ---------------------------------------------------------------------------

/** Names a currency goes by beyond what the price sheet knows. */
const MORE_NAMES: Record<string, string> = {
  دولارات: 'USD',
  الدولارات: 'USD',
  دولارين: 'USD',
  شيكل: 'ILS',
  الشيكل: 'ILS',
  شواكل: 'ILS',
  يورو: 'EUR',
  اليورو: 'EUR',
  دنانير: 'JOD',
};

/** Words that ask, whole: «كم» inside «لحسابكم» asks nothing. */
const ASKING = new Set(['سعر', 'السعر', 'اسعار', 'الاسعار', 'بكم', 'بكام', 'قديش', 'قداش', 'شقد', 'كم', 'شو', 'ايش', 'price', 'rate']);
const ALL_PRICES = new Set(['الاسعار', 'اسعار', 'اسعاركم', 'النشره', 'الصرف']);

/** A word as it is looked up: without its punctuation, and without a leading «و». */
function bareWord(word: string): string {
  const bare = word.replace(/[؟?!.,،:؛"'«»()]/g, '');
  return bare.length > 3 && bare.startsWith('و') ? bare.slice(1) : bare;
}

/** The currency a word names, with or without its article. */
function currencyOfWord(word: string): string | null {
  const bare = bareWord(word);
  if (!bare) return null;
  const found = currencyCodeOf(bare) ?? MORE_NAMES[bare] ?? null;
  if (found || !bare.startsWith('ال')) return found;
  return currencyCodeOf(bare.slice(2)) ?? MORE_NAMES[bare.slice(2)] ?? null;
}

/**
 * What a message in a group asks the price of: a currency's code, ALL for the
 * prices as a whole, or null when it does not ask a price at all. Short
 * messages only: a long one is a conversation for the staff.
 */
export function priceAsked(text: string): string | null {
  const words = foldName(text);
  if (!words || words.length > 120) return null;
  const tokens = words.split(' ');
  const currency = tokens.map(currencyOfWord).find((code): code is string => code !== null) ?? null;
  const bare = tokens.map(bareWord);
  const asks = bare.some((word) => ASKING.has(word)) || /[?؟]/.test(words);
  if (currency) {
    // «الدولار؟» or «كم الدولار» asks; «حولت 100 دولار» does not.
    if (asks || tokens.length <= 2) return currency;
    return null;
  }
  return bare.some((word) => ALL_PRICES.has(word)) && (asks || tokens.length <= 3) ? 'ALL' : null;
}

/**
 * The answer to a price asked in a group, from the prices the customer may
 * see and nothing else. Null when the office has no price for what was asked:
 * the staff answer that, not the bot.
 */
export function composePriceAnswer(sheet: PriceSheet, asked: string, office: string, at: Date): string | null {
  if (asked === 'ALL') return composeBulletin(sheet, office, at);
  const rates = sheet.rates.filter((rate) => rate.baseCode === asked);
  const blocks = pairs(rates).map(pairBlock).filter((block) => block.length > 0);
  if (asked === 'USDT') {
    const usdt = usdtLines(sheet);
    if (usdt.length) blocks.push(usdt);
  }
  if (blocks.length === 0) return null;
  return [
    `سعر ${nameOf(asked)} الآن 👇`,
    '',
    blocks.map((block) => block.join('\n')).join('\n\n'),
    '',
    `${officeMoment(at)} · قابل للتغيير`,
  ].join('\n');
}

/** How long a broadcast to this many groups takes, in whole minutes, at least one. */
export function broadcastMinutes(groups: number, gapSeconds: number): number {
  return Math.max(1, Math.ceil((groups * (gapSeconds + 2)) / 60));
}
