import { westernDigits } from './transfer-request';

/**
 * What the members write in the reverse-movements group: money held from the
 * gold section («لدي 2000 ش من قسم الذهب»), money taken out of it by a word
 * («سحب 500»), what is left asked for, and a movement undone.
 *
 * Read only when it is plain. A message with two sums, or one that speaks of
 * gold and its price, is nobody's balance and is left alone.
 *
 * Pure: the words in, what they say out.
 */

export type ReverseWord =
  | { kind: 'IN' | 'OUT'; amount: bigint; currency: string }
  | { kind: 'ASK_LEFT' }
  | { kind: 'CANCEL' }
  | { kind: 'DONE' };

const E8 = 100_000_000n;

/** One spelling for the letters people write in several ways, without marks or WhatsApp's bold. */
function fold(text: string): string {
  return westernDigits(text)
    .replace(/[‎‏‪-‮⁦-⁩*_~]/g, '')
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

const CURRENCIES: [RegExp, string][] = [
  [/\$|دولار|usd/i, 'USD'],
  [/دينار|jod/i, 'JOD'],
  [/يورو|€|eur/i, 'EUR'],
];

/** The one sum a message names, or null when it names none or several. */
function oneSum(text: string): bigint | null {
  const found = [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)];
  if (found.length !== 1) return null;
  const raw = found[0]![0].replace(/,$/, '');
  if (raw.includes(',') && !/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw)) return null;
  const [whole = '', fraction = ''] = raw.replace(/,/g, '').split('.');
  if (whole.length > 8 || fraction.length > 2) return null;
  const value = BigInt(whole) * E8 + BigInt(`${fraction}00`.slice(0, 2)) * 1_000_000n;
  // «2 الف» is two thousand.
  const after = text.slice(found[0]!.index + found[0]![0].length);
  const scaled = /^\s*(الف|الاف|k\b)/i.test(after) ? value * 1000n : value;
  return scaled > 0n ? scaled : null;
}

const HELD = /(^|\s)(و?(لدي|لديه|لدينا|عندي|عندنا|معي|معنا|رصيد|رصيدي|استلمت|استلمنا|استلام|وصل|وصلني|وصلنا|دخل|اضافه|اضف))(\s|:|$)|(قسم|حساب|من) ?الذهب/;
const TAKEN = /^(سحب|سحبت|سحبنا|خصم|خصمت|اخصم|صرف|صرفت)(\s|:)/;
const NOT_A_BALANCE = /سعر|اسعار|غرام|جرام|عيار|اونص|[?؟]|(^|\s)كم(\s|$)|متبقي|باقي|بقي/;

export function readReverseWord(text: string | null | undefined): ReverseWord | null {
  if (!text) return null;
  const words = fold(text);
  if (!words || words.length > 160) return null;
  const plain = words.replace(/[.!،,:؟?✅👍]+/gu, ' ').replace(/\s+/g, ' ').trim();

  if (/^(الغاء|الغي|ملغي|ملغيه|ملغاه)( الحركه)?$/.test(plain)) return { kind: 'CANCEL' };
  if (/^(تم|تمت)( (التنفيذ|التحويل|الارسال|الحواله|تنفيذها|تحويلها))?$/.test(plain)) return { kind: 'DONE' };
  if (/^(كم )?(ال)?(متبقي|باقي|رصيد|بقي)( (لدي|معي|عندي))?( من)?( (قسم|حساب|رصيد))?( الذهب)?$/.test(plain)) return { kind: 'ASK_LEFT' };

  if (NOT_A_BALANCE.test(words)) return null;
  const taken = TAKEN.test(words);
  if (!taken && !(words.includes('ذهب') && HELD.test(words))) return null;
  const amount = oneSum(words);
  if (amount === null) return null;
  const currency = CURRENCIES.find(([pattern]) => pattern.test(words))?.[1] ?? 'ILS';
  return { kind: taken ? 'OUT' : 'IN', amount, currency };
}

export interface ReverseMove {
  kind: string;
  amount: bigint;
}

/**
 * What came in, what was taken and what is left — counted from when the
 * balance last ran out, so «taken 500 of 2,000» speaks of the money in hand and
 * not of last month's. The movements oldest first, the undone ones left out.
 */
export function reverseBalance(moves: ReverseMove[]): { received: bigint; taken: bigint; left: bigint } {
  let received = 0n;
  let taken = 0n;
  for (const move of moves) {
    if (move.kind === 'IN') {
      if (received - taken <= 0n) {
        // What was taken beyond the last balance is owed out of this one.
        taken -= received;
        received = 0n;
      }
      received += move.amount;
    } else if (move.kind === 'OUT') {
      taken += move.amount;
    }
  }
  return { received, taken, left: received - taken };
}

const UNIT: Record<string, string> = { ILS: 'شيكل', USD: 'دولار', JOD: 'دينار', EUR: 'يورو' };

/** A sum as the group reads it: «1,500 شيكل», the decimals only when there are any. */
export function reverseMoney(value: bigint, currency: string): string {
  const minus = value < 0n;
  const abs = minus ? -value : value;
  const cents = (abs % E8) / 1_000_000n;
  const whole = (abs / E8).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${minus ? '-' : ''}${whole}${cents ? `.${cents.toString().padStart(2, '0')}` : ''} ${UNIT[currency] ?? currency}`;
}

/** The bot's answer under a movement: what it did, then where the balance stands. */
export function reverseAnswer(
  what: { kind: 'IN' | 'OUT' | 'UNDO' | 'EDIT'; amount: bigint } | null,
  stand: { received: bigint; taken: bigint; left: bigint },
  currency: string,
): string {
  const lines: string[] = [];
  if (what) {
    const head = { IN: '✅ أُضيف من الذهب', OUT: '✅ خُصم', UNDO: '↩️ أُلغيت حركة', EDIT: '✏️ عُدّل المبلغ إلى' }[what.kind];
    lines.push(`${head}: *${reverseMoney(what.amount, currency)}*`);
  }
  if (stand.received > 0n) lines.push(`المسحوب: ${reverseMoney(stand.taken, currency)} من ${reverseMoney(stand.received, currency)}`);
  if (stand.left < 0n) lines.push(`⚠️ السحب أكبر من الرصيد بـ *${reverseMoney(-stand.left, currency)}*`);
  else lines.push(`💰 المتبقي: *${reverseMoney(stand.left, currency)}*`);
  return lines.join('\n');
}
