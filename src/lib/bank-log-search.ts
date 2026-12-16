import { folded, plain, wordsMatch } from './arabic-search';

/**
 * Looking for a transfer in the bank log, the way people have it in hand: a
 * name in any spelling and any order, an account or a phone however it was
 * written, a sum, or some of these together — «احمد 2000», «2000 دولار».
 */

const SCALE = 100_000_000n;
/** The largest amount the database can hold, or be asked for. */
const LARGEST = 9_223_372_036_854_775_807n;

/** A sum as it may be typed, "1740" or "1,740.5", scaled as amounts are kept; null when it is not one — a phone or an account is too long to be. */
export function typedSum(term: string): bigint | null {
  const bare = term.replace(/[,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(bare)) return null;
  const [whole, fraction = ''] = bare.split('.');
  const sum = BigInt(whole!) * SCALE + BigInt((fraction + '00').slice(0, 2)) * 1_000_000n;
  return sum > LARGEST ? null : sum;
}

const CURRENCY: Record<string, string> = {
  شيكل: 'ILS',
  شيقل: 'ILS',
  ش: 'ILS',
  '₪': 'ILS',
  دولار: 'USD',
  $: 'USD',
  دينار: 'JOD',
  يورو: 'EUR',
  '€': 'EUR',
};

export interface LogQuery {
  words: string[];
  /** Numbers typed beside each other: one written with spaces, or several. */
  numbers: string[][];
  currency: string | null;
}

export function readLogQuery(query: string): LogQuery {
  const words: string[] = [];
  const numbers: string[][] = [];
  let beside = false;
  const tokens = plain(query.replace(/٫/g, '.').replace(/٬/g, ','))
    // «2000$» and «2000شيكل», written against the number.
    .replace(/[$₪€]/g, ' $& ')
    .replace(/(\d)(?=[\u0621-\u064a])/g, '$1 ')
    .split(' ')
    .filter(Boolean);
  for (const token of tokens) {
    if (/\d/.test(token) && /^[\d.,+\-#()]+$/.test(token)) {
      if (beside) numbers.at(-1)!.push(token);
      else numbers.push([token]);
      beside = true;
    } else {
      words.push(token);
      beside = false;
    }
  }
  // «2000 دولار»: the money's kind — beside a number only, or it is a word like any other.
  const at = numbers.length ? words.findIndex((word) => CURRENCY[word]) : -1;
  const currency = at < 0 ? null : CURRENCY[words.splice(at, 1)[0]!]!;
  return { words, numbers, currency };
}

/** A number's digits; a whole phone as its last nine, so 0591234567 and +970591234567 are one. */
export function numberKey(text: string): string {
  const digits = folded(text).replace(/\D/g, '');
  return /^(0|00970|970|00972|972)5\d{8}$/.test(digits) ? digits.slice(-9) : digits;
}

/** Fewer digits than this are a sum or a deal's number, not a piece of an account: too many hold them. */
export const ACCOUNT_DIGITS = 4;
/** As many as this are looked for anywhere in an account; fewer only at its start or its end: «2000» sits by chance inside many an IBAN. */
const INSIDE_DIGITS = 6;

export interface LogRow {
  names: (string | null | undefined)[];
  accounts: (string | null | undefined)[];
  reference: string | null;
  /** The bank's own numbers for it, as its receipts show them. */
  codes?: string[];
  amount: bigint;
  currency: string;
}

/** Whether a number typed is this transfer's sum. */
export const isSum = (text: string, amount: bigint): boolean => {
  const sum = typedSum(text);
  return sum !== null && sum === amount;
};

function numberFits(row: LogRow, text: string, money: boolean): boolean {
  if (isSum(text, row.amount)) return true;
  // Written as money — «2000 شيكل», «1,740.5» — it is nothing else.
  if (money || /\d[.,]\d/.test(text)) return false;
  const digits = numberKey(text);
  if (!digits) return false;
  if (digits.length < ACCOUNT_DIGITS) {
    const last = /(\d+)$/.exec(row.reference ?? '')?.[1];
    return last !== undefined && Number(last) === Number(digits);
  }
  const whole = (value: string | null | undefined) => folded(value ?? '').replace(/\D/g, '');
  if (digits.length >= INSIDE_DIGITS) return [...row.accounts, row.reference, ...(row.codes ?? [])].some((value) => whole(value).includes(digits));
  return (
    whole(row.reference).endsWith(digits) ||
    (row.codes ?? []).some((code) => whole(code).endsWith(digits)) ||
    row.accounts.some((value) => {
      const account = whole(value);
      const phone = numberKey(account);
      // A phone kept as 970599… begins with 0599 to whoever reads it out.
      return account.endsWith(digits) || account.startsWith(digits) || (phone !== account && `0${phone}`.startsWith(digits));
    })
  );
}

/** Whether a transfer answers everything that was typed. */
export function logRowFits(row: LogRow, query: LogQuery): boolean {
  if (query.currency && row.currency !== query.currency) return false;
  const money = query.currency !== null;
  if (!query.numbers.every((run) => numberFits(row, run.join(''), money) || run.every((one) => numberFits(row, one, money)))) return false;
  if (query.words.length === 0) return true;
  // An account is also read without its spaces: «PS92 PALS» and «PS92PALS».
  const accounts = row.accounts.flatMap((value) => (value ? [value, value.replace(/[\s-]/g, '')] : []));
  return wordsMatch([...row.names, row.reference, ...accounts, ...(row.codes ?? [])].filter(Boolean).join(' '), query.words.join(' '));
}

/**
 * The longest piece of a word that is always written one way — without the
 * letters people mix up (أ ا، ة ه، ى ي، ؤ و) — for the database to narrow by
 * before each row is read closely. «احمد» gives «حمد». Null when it has none.
 */
export function steadyPart(word: string): string | null {
  const bare = word.length > 3 && word.startsWith('ال') ? word.slice(2) : word;
  const parts = bare.split(/[ايهو]/).filter(Boolean);
  return parts.sort((a, b) => b.length - a.length)[0] ?? null;
}
