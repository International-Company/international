import { convert, invertRate } from '@/core/money/money';

/**
 * A remittance paid partly in other money: 1,000 dollars sent, 500 of them
 * handed over as dollars and the rest as 1,700 shekels at a price agreed at
 * the counter.
 *
 * The shekels are an exchange of their own — the office buys them and gives
 * dollars, which go straight into the remittance — so the price is written the
 * way the board writes the pair (1 USD = 3.40 ILS), whichever side the customer
 * is on. Pure: the same figures on the screen and on the server.
 */

export interface PairRate {
  baseCode: string;
  quoteCode: string;
  buyRate: bigint;
  sellRate: bigint;
  midRate: bigint;
}

/** The home money: a board row with it as the base is never read. */
const HOME = 'ILS';
/** With no row on the board, the stronger money is the base: 1 JOD = 1.41 USD, 1 USD = 3.40 ILS. */
const STRENGTH = ['KWD', 'JOD', 'GBP', 'EUR', 'USD'];

export interface Pair {
  base: string;
  quote: string;
  /** The board's row for it, when there is one. */
  row: PairRate | null;
}

/** How the price of `paid` against `into` is written, and the board's row for it. */
export function pairFor(paid: string, into: string, rates: PairRate[]): Pair {
  const find = (base: string, quote: string) =>
    base === HOME ? null : (rates.find((rate) => rate.baseCode === base && rate.quoteCode === quote) ?? null);
  const direct = find(paid, into);
  if (direct) return { base: paid, quote: into, row: direct };
  const inverse = find(into, paid);
  if (inverse) return { base: into, quote: paid, row: inverse };
  const rank = (code: string) => (code === HOME ? 99 : STRENGTH.indexOf(code) === -1 ? 50 : STRENGTH.indexOf(code));
  return rank(paid) <= rank(into) ? { base: paid, quote: into, row: null } : { base: into, quote: paid, row: null };
}

/**
 * The board's price for this, as the office would trade it: taking the base in,
 * it buys; giving the base out, it sells.
 */
export function boardPrice(paid: string, pair: Pair): bigint | null {
  if (!pair.row) return null;
  return paid === pair.base ? pair.row.buyRate : pair.row.sellRate;
}

/** What `amount` of the paid money comes to in the remittance's, at `price` (1 base = price quote). */
export function convertPaid(amount: bigint, paid: string, pair: Pair, price: bigint, decimals: number): bigint {
  if (amount <= 0n || price <= 0n) return 0n;
  return convert(amount, paid === pair.base ? price : invertRate(price), decimals);
}

/** One of the paid money in the remittance's, as the exchange row records its rate. */
export function appliedRate(paid: string, pair: Pair, price: bigint): bigint {
  return paid === pair.base ? price : invertRate(price);
}

/**
 * What the office kept on the exchange, in the remittance's money: the paid
 * money at the board's middle price, less what it was counted as. Nothing when
 * the board has no row for the pair, rather than a figure made up.
 */
export function exchangeProfit(amount: bigint, paid: string, pair: Pair, converted: bigint, decimals: number): bigint {
  if (!pair.row) return 0n;
  return convertPaid(amount, paid, pair, pair.row.midRate, decimals) - converted;
}
