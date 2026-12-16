import { readTransferRequests, westernDigits, type ReadRequest } from './transfer-request';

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

/** What the words of the group mean, each list the office's own to change. */
export const WORD_KINDS = ['IN', 'OUT', 'DONE', 'ASK_LEFT', 'CANCEL'] as const;
export type WordKind = (typeof WORD_KINDS)[number];
export type ReverseWords = Record<WordKind, string[]>;

/** The words as they were before anyone changed them. «…» stands for anything written between. */
export const DEFAULT_WORDS: ReverseWords = {
  IN: [
    'قسم الذهب', 'حساب الذهب', 'من الذهب', 'رصيد … ذهب', 'رصيدي … ذهب', 'لدي … ذهب', 'لديه … ذهب', 'لدينا … ذهب',
    'عندي … ذهب', 'عندنا … ذهب', 'معي … ذهب', 'معنا … ذهب', 'استلمت … ذهب', 'استلمنا … ذهب', 'استلام … ذهب',
    'وصل … ذهب', 'وصلني … ذهب', 'وصلنا … ذهب', 'دخل … ذهب', 'إضافة … ذهب', 'أضف … ذهب',
  ],
  OUT: ['سحب', 'سحبت', 'سحبنا', 'خصم', 'خصمت', 'اخصم', 'صرف', 'صرفت'],
  DONE: ['تم', 'تمت', 'تم التنفيذ', 'تم التحويل', 'تم الإرسال', 'تم الحوالة', 'تمت الحوالة', 'تم تنفيذها', 'تم تحويلها'],
  ASK_LEFT: ['المتبقي', 'الباقي', 'الرصيد', 'بقي'],
  CANCEL: ['إلغاء', 'الغي', 'ملغي', 'ملغية', 'ملغاة'],
};

const NOT_A_BALANCE = /سعر|اسعار|غرام|جرام|عيار|اونص|[?؟]|(^|\s)كم(\s|$)|متبقي|باقي|بقي/;
const MONEY_WORD = /^(ش|شيكل|شواكل|شيقل|دولار|دينار|يورو|الف|الاف|usd|ils|jod|eur|nis)$/i;

/**
 * A message's words one by one, «ال» and the marks around them aside: «الذهب»
 * and «ذهب» are one word — and so is «الدهب», the ذ written as it is said.
 */
const tokens = (text: string): string[] =>
  fold(text)
    .replace(/\.{2,}/g, ' … ')
    .replace(/[^\p{L}\p{N}…]+/gu, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => (/^(ال|لل).{3,}$/.test(word) ? word.slice(2) : word).replace(/ذ/g, 'د'));

/** Whether the message holds the words, whole and in their order: next to each other, or apart where «…» is written. */
function holds(message: string[], phrase: string): boolean {
  const parts: string[][] = [[]];
  for (const word of tokens(phrase)) {
    if (word === '…') parts.push([]);
    else parts[parts.length - 1]!.push(word);
  }
  const wanted = parts.filter((part) => part.length > 0);
  if (wanted.length === 0) return false;
  let from = 0;
  for (const part of wanted) {
    let at = -1;
    for (let index = from; index + part.length <= message.length && at < 0; index++) {
      if (part.every((word, offset) => message[index + offset] === word || (offset === 0 && message[index] === `و${word}`))) at = index;
    }
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}

const same = (a: string[], b: string[]) => a.length > 0 && a.length === b.length && a.every((word, index) => word === b[index]);

/**
 * «2000 لقسم الذهب», «2000 للذهب»: a sum put to the section, with nothing else
 * said. With a verb before it — «دفعت 2000 لقسم الذهب» — the money may have gone
 * the other way, and it is left alone.
 */
function putTo(folded: string, message: string[], phrase: string): boolean {
  const said = message
    .map((word) => word.replace(/^\d+/, ''))
    .filter((word) => word && word !== 'مبلغ' && !MONEY_WORD.test(word));
  const [first = '', ...rest] = tokens(phrase);
  if (rest.length === 0) return false;
  if (first === 'من') return /(^|[\s\d])لل/.test(folded) && same(rest, said);
  return same([`ل${first}`, ...rest], said);
}

/** The stored lists; one never changed, or unreadable, is as it was. */
export function parseWords(raw: unknown): ReverseWords {
  const stored = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<WordKind, unknown>>;
  const listOf = (kind: WordKind) => {
    const list = stored[kind];
    return Array.isArray(list) ? list.filter((word): word is string => typeof word === 'string') : DEFAULT_WORDS[kind];
  };
  return { IN: listOf('IN'), OUT: listOf('OUT'), DONE: listOf('DONE'), ASK_LEFT: listOf('ASK_LEFT'), CANCEL: listOf('CANCEL') };
}

/** Why a word cannot be put in a list, or null when it can: money is counted by these, so none may be vague. */
export function wordRefusal(kind: WordKind, word: string, words: ReverseWords): string | null {
  const said = tokens(word).filter((part) => part !== '…');
  if (said.join('').length < 2) return 'اكتب كلمة من حرفين على الأقل';
  if (word.trim().length > 40) return 'الكلمة طويلة جداً';
  if (/\d/.test(fold(word))) return 'اكتب الكلمة وحدها دون المبلغ';
  if (said.every((part) => MONEY_WORD.test(part))) return 'اسم العملة وحده لا يكفي: كل مبلغ يُكتب سيُحسب';
  if ((kind === 'IN' || kind === 'OUT') && NOT_A_BALANCE.test(fold(word))) return 'هذه كلمة سؤال أو سعر، فلا تُحسب حركة';
  if ((kind === 'DONE' || kind === 'ASK_LEFT' || kind === 'CANCEL') && /…|\.{2,}/.test(word)) return 'اكتب العبارة كاملة دون «…»';
  for (const other of WORD_KINDS) {
    if (words[other].some((entry) => same(tokens(entry), tokens(word)))) return other === kind ? 'موجودة في القائمة' : 'موجودة في قائمة أخرى';
  }
  return null;
}

export function readReverseWord(text: string | null | undefined, words: ReverseWords = DEFAULT_WORDS): ReverseWord | null {
  if (!text) return null;
  const folded = fold(text);
  if (!folded || folded.length > 160) return null;
  const said = tokens(text);
  const whole = (kind: WordKind, message: string[]) => words[kind].some((word) => same(tokens(word), message));

  if (whole('CANCEL', said) || (said.length > 1 && said.at(-1) === 'حركه' && whole('CANCEL', said.slice(0, -1)))) return { kind: 'CANCEL' };
  if (whole('DONE', said)) return { kind: 'DONE' };
  // «كم المتبقي لدي من قسم الذهب» asks the same as «المتبقي».
  const asked = said[0] === 'كم' ? said.slice(1) : said;
  const bare = asked.join(' ').replace(/( (لدي|معي|عندي))?( من)?( (قسم|حساب|رصيد))?( دهب)?$/, '').split(' ');
  if (whole('ASK_LEFT', said) || whole('ASK_LEFT', asked) || whole('ASK_LEFT', bare)) return { kind: 'ASK_LEFT' };

  if (NOT_A_BALANCE.test(folded)) return null;
  // Taken out: the word first, «سحب 500 …», or nothing but the sum and the word, «500 سحب».
  const noSum = said.filter((word) => !/^\d+$/.test(word) && !MONEY_WORD.test(word));
  const taken = words.OUT.some((word) => {
    const phrase = tokens(word);
    return same(phrase, said.slice(0, phrase.length)) || same(phrase, noSum);
  });
  if (!taken && !words.IN.some((word) => holds(said, word) || putTo(folded, said, word))) return null;
  const amount = oneSum(folded);
  if (amount === null) return null;
  const currency = CURRENCIES.find(([pattern]) => pattern.test(folded))?.[1] ?? 'ILS';
  return { kind: taken ? 'OUT' : 'IN', amount, currency };
}

const ONE_LINE_UNIT = '(?:₪|\\$|€|شيكل|شيقل|شواكل|دولار|دينار|يورو|ش(?![\\p{L}])|ils|nis|usd|jod|eur)';
/** What may stand against a number without being part of it: nothing more digits or a point. */
const ALONE = { before: '(?<![\\d.,/\\p{L}])', after: '(?![\\d/]|[.,]\\d)' };
const LONG_NUMBER = new RegExp(`${ALONE.before}(?:[a-z]{2}\\d{2}[a-z0-9]{10,30}|\\+?\\d{7,24})${ALONE.after}`, 'giu');
const SUM_WITH_UNIT = new RegExp(
  `${ALONE.before}(?:\\d[\\d,]{0,9}(?:\\.\\d{1,2})?\\s*${ONE_LINE_UNIT}|[$₪€]\\s*\\d[\\d,]{0,9}(?:\\.\\d{1,2})?)(?![\\p{L}\\d])`,
  'giu',
);
const SHORT_NUMBER = new RegExp(`${ALONE.before}\\d{1,6}(?:\\.\\d{1,2})?${ALONE.after}`, 'gu');

/**
 * The transfers a message of this group asks for: a line for each thing, as
 * everywhere, or all of it run together — «0598105291 ابراهيم سعيد بال باي 175
 * شيكل» — when it holds one account and one sum and no more. Only here: what
 * is read is taken off a balance once it is carried out, and never paid by it.
 */
export function readGroupTransfers(text: string, channels: string[]): ReadRequest[] {
  const asked = readTransferRequests(text, channels);
  if (asked.length > 0) return asked;
  const flat = westernDigits(text).replace(/[‎‏*_~]/g, '');
  if (flat.length > 250) return [];
  const accounts = flat.match(LONG_NUMBER) ?? [];
  if (accounts.length !== 1) return [];
  const rest = flat.replace(accounts[0]!, '\n');
  const named = rest.match(SUM_WITH_UNIT) ?? [];
  const sums = named.length > 0 ? named : (rest.match(SHORT_NUMBER) ?? []);
  if (sums.length !== 1) return [];
  let words = rest.replace(sums[0]!, '\n');
  // The bank on a line of its own, or it is read as part of the name.
  const bank = [...channels].sort((a, b) => b.length - a.length).find((channel) => words.includes(channel));
  if (bank) words = words.replace(bank, `\n${bank}\n`);
  else words = words.replace(/(?:بال|جوال)\s*(?:باي|بي|بى)(?!\p{L})/u, '\n$&\n');
  return readTransferRequests([accounts[0]!, sums[0]!, words].join('\n'), channels);
}

export interface ReverseMove {
  kind: string;
  amount: bigint;
}

/**
 * What came in, what was taken and what is left — counted from when the
 * balance last ran out, so «taken 500 of 2,000» speaks of the money in hand and
 * not of last month's. The movements oldest first, the undone ones left out.
 *
 * At exactly nothing left the account is closed: what is taken after that was
 * not paid from the gold section, and counts for nothing until a new sum comes.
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
    } else if (move.kind === 'OUT' && received !== taken) {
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
