import { folded } from '@/lib/arabic-search';
import { isSum, logRowFits, readLogQuery } from '@/lib/bank-log-search';

/** A transfer carried out, as the bank log tells of it. */
export interface Item {
  kind: 'deal' | 'request' | 'tiktok';
  id: string;
  reference: string | null;
  name: string | null;
  account: string | null;
  bank: string | null;
  amount: string;
  currency: string;
  at: string;
  by: string | null;
  /** What was sent, when it was closed short of its sum. */
  sent: string | null;
  receipts: string[];
  /** The bank's own numbers for it, read off its receipts. */
  codes: string[];
}

/** The office's own time, whatever the device is set to. */
export const OFFICE_ZONE = 'Asia/Hebron';

export const itemKey = (item: Item) => `${item.kind}:${item.id}`;

export const receiptSrc = (item: Item, file: string) =>
  `/api/bank-log/receipt?kind=${item.kind}&id=${encodeURIComponent(item.id)}&file=${encodeURIComponent(file)}`;

/** Whether a transfer on the screen answers what is typed, by the server's own rules. */
export function itemFits(item: Item, term: string): boolean {
  return logRowFits(
    {
      names: [item.name, item.bank],
      accounts: [item.account],
      reference: item.reference,
      codes: item.codes,
      amount: BigInt(item.amount),
      currency: item.currency,
    },
    readLogQuery(term),
  );
}

/** What to mark of a search in each part of a transfer: the words in its name, the number in its sum or its account. */
export function marksFor(term: string): (item: Item) => { name: string; account: string; amount: string } {
  const read = readLogQuery(term);
  const name = read.words.join(' ');
  const number = read.numbers[0]?.join('') ?? '';
  return (item) => {
    const sum = number !== '' && isSum(number, BigInt(item.amount));
    return { name, account: sum ? '' : number, amount: sum ? number : '' };
  };
}

/** The number on a receipt that answers what is typed, when it is that and not the account that does. */
export function codeFor(item: Item, term: string): string | null {
  const bare = (text: string) => folded(text).replace(/[^\p{L}\p{N}]/gu, '');
  const wanted = term
    .split(/\s+/)
    .map(bare)
    .filter((word) => /\d/.test(word) && word.length >= 4);
  return item.codes.find((code) => wanted.some((word) => bare(code).includes(word) && !bare(item.account ?? '').includes(word))) ?? null;
}
