/**
 * What raises a deal for the supervisor's review — the rules alone, without
 * the database, so they are pinned by tests and read the same everywhere.
 *
 * - REVERSED_AFTER_CASH: the deal took cash and was later deleted. The one
 *   way a teller can keep money the books then forget.
 * - SPLIT: one customer's money in several deals the same day, each smaller
 *   than one deal would have been.
 * - OFF_RATE: struck at a price further from the board than the office allows,
 *   with no price exception approved for it.
 * - SAMPLE: none of the above — picked at random so that every deal might be
 *   looked at, and the teller knows it.
 */

export const REVIEW_REASONS = ['REVERSED_AFTER_CASH', 'SPLIT', 'OFF_RATE', 'SAMPLE'] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];

const SCALE = 100_000_000n;

/**
 * How far a deal's price is from the board, in hundredths of a percent: the
 * nearest of the board's buy and sell prices, either way up — a pair may be
 * stored as the board shows it or flipped.
 */
export function rateDeviationBps(rate: bigint, board: { buy: bigint; sell: bigint }): number | null {
  if (rate <= 0n) return null;
  const candidates = [board.buy, board.sell]
    .filter((value) => value > 0n)
    .flatMap((value) => [value, (SCALE * SCALE) / value]);
  if (candidates.length === 0) return null;
  let least: bigint | null = null;
  for (const candidate of candidates) {
    const gap = rate > candidate ? rate - candidate : candidate - rate;
    const bps = (gap * 10_000n) / candidate;
    if (least === null || bps < least) least = bps;
  }
  return least === null ? null : Number(least);
}

/** Who the customer is, for telling two deals are the same person's: their file, or their phone. */
export function customerKey(deal: { customerId: string | null; counterpartyPhone: string | null }): string | null {
  if (deal.customerId) return `c:${deal.customerId}`;
  const tail = (deal.counterpartyPhone ?? '').replace(/\D/g, '').slice(-9);
  return tail.length === 9 ? `p:${tail}` : null;
}

/** The deals that are one customer's money in this many deals or more, by id. */
export function splitDeals(
  deals: { id: string; customerId: string | null; counterpartyPhone: string | null }[],
  atLeast: number,
): Map<string, number> {
  const byCustomer = new Map<string, string[]>();
  for (const deal of deals) {
    const key = customerKey(deal);
    if (!key) continue;
    const list = byCustomer.get(key) ?? [];
    list.push(deal.id);
    byCustomer.set(key, list);
  }
  const raised = new Map<string, number>();
  for (const ids of byCustomer.values()) {
    if (ids.length < Math.max(2, atLeast)) continue;
    for (const id of ids) raised.set(id, ids.length);
  }
  return raised;
}

/** Picked at random, the same way every time it is asked: this share of deals, in percent. */
export function sampled(id: string, percent: number): boolean {
  if (percent <= 0) return false;
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 10_000 < percent * 100;
}
