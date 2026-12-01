/**
 * The figures of a deal put right: what is paid out at the corrected price,
 * divided between notes and the bank as the deal was, and the office's profit
 * on it measured against the same mid-price. Pure, so it is pinned by tests.
 */

import { convert, MONEY_FACTOR, roundToDecimals } from '@/core/money/money';

/** The new payout divided as the old one was: all to the bank, all in notes, or the bank's share kept, to the money's precision. */
export function dividePayout(total: bigint, was: { cash: bigint; bank: bigint }, decimals = 2): { cash: bigint; bank: bigint } {
  const whole = was.cash + was.bank;
  if (was.bank === 0n || whole === 0n) return { cash: total, bank: 0n };
  if (was.cash === 0n) return { cash: 0n, bank: total };
  const bank = roundToDecimals((total * was.bank) / whole, decimals);
  return { cash: total - bank, bank };
}

/** What is paid out for the coins at a price, snapped to the money's precision. */
export const payoutFor = (coins: bigint, rate: bigint, decimals: number) => convert(coins, rate, decimals);

/**
 * The profit at the new figures, against the mid-price the old deal was measured
 * by: what the coins were worth at the mid, less what is paid. Kept in the money
 * paid out, as every deal's profit is.
 */
export function profitAtSameMid(old: { fromAmount: bigint; toAmount: bigint; profit: bigint }, coins: bigint, paid: bigint): bigint {
  if (old.fromAmount === 0n) return 0n;
  const worth = ((old.toAmount + old.profit) * coins) / old.fromAmount;
  return worth - paid;
}

/**
 * A price far from the one it is checked against is a typing slip — 3.13
 * written 31.3 would pay ten times the money — refused rather than recorded.
 * Within half to one and a half times.
 */
export function priceIsSane(rate: bigint, against: bigint | null): boolean {
  if (rate <= 0n) return false;
  if (!against || against <= 0n) return true;
  return rate * 2n >= against && rate * 2n <= against * 3n;
}

/** A rate per coin from two figures, for showing. */
export const rateOf = (coins: bigint, paid: bigint) => (coins > 0n ? (paid * MONEY_FACTOR) / coins : 0n);

/** The payout at a price less a percentage taken off it: 4112 × 3.13 less 2%. The percentage is scaled as money is. */
export function lessPercent(base: bigint, percent: bigint, decimals: number): bigint {
  return roundToDecimals(base - (base * percent) / (100n * MONEY_FACTOR), decimals);
}

/** The percentage a typed payout comes to off the price's: what it gives up, scaled as money is, to two places. */
export function percentOff(base: bigint, paid: bigint): bigint {
  if (base <= 0n) return 0n;
  return roundToDecimals(((base - paid) * 100n * MONEY_FACTOR) / base, 2);
}
