/**
 * المدقق الذكي — the rules alone, without the database, so they are pinned by
 * tests and read the same everywhere. Four questions are asked of a teller's
 * day:
 *
 * - DUPLICATE: the same deal recorded twice, or one bank receipt standing for
 *   two transfers.
 * - AMOUNT: the figures of a deal that do not agree with its own price, or its
 *   cash and transfer parts that do not add up to it.
 * - RATE: a price that gave the customer more than the board allowed, or a
 *   board price already replaced when the deal was struck.
 * - RECEIPT: a transfer marked sent with no receipt, a receipt for less or
 *   more than the transfer, to another account, or read by hand.
 *
 * Nothing here decides: each finding is put before the supervisor, who says
 * whether it is sound, a mistake put right, or a breach.
 */

import { customerKey, rateDeviationBps } from './review-rules';
import { sentToLinkedAccount } from '../bank/account-match';

export const SCALE = 100_000_000n;
/** One whole shekel or dollar, scaled. */
export const WHOLE = SCALE;

export const AREAS = ['DUPLICATE', 'AMOUNT', 'RATE', 'RECEIPT'] as const;
export type Area = (typeof AREAS)[number];

export const SEVERITIES = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const FINDING_CODES = [
  'DUP_DEAL',
  'DUP_RECEIPT',
  'MATH_GAP',
  'LEGS_MISMATCH',
  'RATE_LOSS',
  'OFF_RATE',
  'STALE_RATE',
  'CONFIRMED_NO_RECEIPT',
  'PAID_LESS',
  'PAID_MORE',
  'RECEIPT_UNREAD',
  'RECEIPT_EDITED',
  'OTHER_ACCOUNT',
  'REJECTED_OPEN',
] as const;
export type FindingCode = (typeof FINDING_CODES)[number];

export const AREA_OF: Record<FindingCode, Area> = {
  DUP_DEAL: 'DUPLICATE',
  DUP_RECEIPT: 'DUPLICATE',
  MATH_GAP: 'AMOUNT',
  LEGS_MISMATCH: 'AMOUNT',
  RATE_LOSS: 'RATE',
  OFF_RATE: 'RATE',
  STALE_RATE: 'RATE',
  CONFIRMED_NO_RECEIPT: 'RECEIPT',
  PAID_LESS: 'RECEIPT',
  PAID_MORE: 'RECEIPT',
  RECEIPT_UNREAD: 'RECEIPT',
  RECEIPT_EDITED: 'RECEIPT',
  OTHER_ACCOUNT: 'RECEIPT',
  REJECTED_OPEN: 'RECEIPT',
};

export const VERDICTS = ['OK', 'FIXED', 'VIOLATION'] as const;
export type Verdict = (typeof VERDICTS)[number];

const abs = (value: bigint) => (value < 0n ? -value : value);

/** Hundredths of a percent that `part` is of `whole`. */
export function bpsOf(part: bigint, whole: bigint): number {
  if (whole <= 0n) return 0;
  return Number((abs(part) * 10_000n) / whole);
}

/**
 * The board's price for this deal, as units of what the customer takes for one
 * unit of what they give: the office buys the base at its buy price, and sells
 * it at its sell price. Null when the board is for another pair.
 */
export function boardPerFrom(
  deal: { fromCurrency: string; toCurrency: string },
  board: { baseCode: string; quoteCode: string; buyRate: bigint; sellRate: bigint },
): bigint | null {
  if (deal.fromCurrency === board.baseCode && deal.toCurrency === board.quoteCode) {
    return board.buyRate > 0n ? board.buyRate : null;
  }
  if (deal.fromCurrency === board.quoteCode && deal.toCurrency === board.baseCode) {
    return board.sellRate > 0n ? (SCALE * SCALE) / board.sellRate : null;
  }
  return null;
}

/**
 * What the customer took beyond what the board gave them, in what they took:
 * positive is the office's loss, negative its gain. Null without a board for the pair.
 */
export function rateLoss(
  deal: { fromCurrency: string; toCurrency: string; fromAmount: bigint; toAmount: bigint },
  board: { baseCode: string; quoteCode: string; buyRate: bigint; sellRate: bigint },
): { loss: bigint; expected: bigint; bps: number; perFrom: bigint } | null {
  const perFrom = boardPerFrom(deal, board);
  if (!perFrom) return null;
  const expected = (deal.fromAmount * perFrom) / SCALE;
  if (expected <= 0n) return null;
  const loss = deal.toAmount - expected;
  return { loss, expected, perFrom, bps: loss > 0n ? bpsOf(loss, expected) : -bpsOf(loss, expected) };
}

/** The board's price read either way up, for a deal the board's pair does not name directly. */
export { rateDeviationBps };

/**
 * How far a deal's own figures are from its own price: what it should have
 * paid at the rate written on it, against what it did. The rate may be stored
 * either way up, so the nearer reading is taken. Only for deals between two
 * monies — a fee-taking transfer in one money has no price to agree with.
 */
export function mathGap(deal: {
  fromCurrency: string;
  toCurrency: string;
  fromAmount: bigint;
  toAmount: bigint;
  rate: bigint;
}): { gap: bigint; expected: bigint; bps: number; customerGotMore: boolean } | null {
  if (deal.fromCurrency === deal.toCurrency || deal.rate <= 0n || deal.rate === SCALE) return null;
  const straight = (deal.fromAmount * deal.rate) / SCALE;
  const flipped = (deal.fromAmount * SCALE) / deal.rate;
  const expected = abs(straight - deal.toAmount) <= abs(flipped - deal.toAmount) ? straight : flipped;
  if (expected <= 0n) return null;
  const gap = deal.toAmount - expected;
  return { gap: abs(gap), expected, bps: bpsOf(gap, expected), customerGotMore: gap > 0n };
}

/** Whether a deal's cash and transfer parts add up to its two sides. Old deals without parts pass. */
export function legsAgree(deal: {
  fromAmount: bigint;
  toAmount: bigint;
  intakeCashAmount: bigint;
  intakeBrokerAmount: bigint;
  payoutCashAmount: bigint;
  payoutBankAmount: bigint;
}): { intake: boolean; payout: boolean } {
  const intakeParts = deal.intakeCashAmount + deal.intakeBrokerAmount;
  const payoutParts = deal.payoutCashAmount + deal.payoutBankAmount;
  return {
    intake: intakeParts === 0n || intakeParts === deal.fromAmount,
    payout: payoutParts === 0n || payoutParts === deal.toAmount,
  };
}

export interface DealForTwins {
  id: string;
  type: string;
  createdAt: Date;
  createdById: string;
  customerId: string | null;
  counterpartyPhone: string | null;
  counterpartyName?: string | null;
  fromCurrency: string;
  fromAmount: bigint;
  toCurrency: string;
  toAmount: bigint;
}

/**
 * Deals that look like one deal recorded twice: the same kind, the same sums
 * either side, for the same customer — or, with none named, by the same teller —
 * within this many minutes of each other. Each group is listed oldest first.
 */
export function twinDeals(deals: DealForTwins[], withinMinutes = 10): string[][] {
  const sorted = [...deals].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const window = withinMinutes * 60_000;
  const byShape = new Map<string, DealForTwins[]>();
  for (const deal of sorted) {
    const who = customerKey(deal) ?? `t:${deal.createdById}`;
    const shape = [deal.type, deal.fromCurrency, deal.fromAmount, deal.toCurrency, deal.toAmount, who].join('|');
    const list = byShape.get(shape) ?? [];
    list.push(deal);
    byShape.set(shape, list);
  }
  const groups: string[][] = [];
  for (const list of byShape.values()) {
    let current: DealForTwins[] = [];
    for (const deal of list) {
      const last = current[current.length - 1];
      if (last && deal.createdAt.getTime() - last.createdAt.getTime() <= window) {
        current.push(deal);
      } else {
        if (current.length > 1) groups.push(current.map((entry) => entry.id));
        current = [deal];
      }
    }
    if (current.length > 1) groups.push(current.map((entry) => entry.id));
  }
  return groups;
}

const digitsOf = (value: string | null | undefined) =>
  (value ?? '').replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660)).replace(/[^0-9]/g, '');

/**
 * Whether the account a receipt shows is the one the transfer asked for: the
 * same last four digits, one written inside the other, or the bank account a
 * requested phone is linked to. Unknown — too few digits either side — passes.
 */
export function accountsAgree(asked: string | null | undefined, read: string | null | undefined): boolean {
  const a = digitsOf(asked);
  const r = digitsOf(read);
  if (a.length < 4 || r.length < 4) return true;
  if (a.slice(-4) === r.slice(-4)) return true;
  if (a.includes(r) || r.includes(a)) return true;
  // 0599… and 970599… are one phone.
  if (a.slice(-9) === r.slice(-9)) return true;
  return sentToLinkedAccount(asked, read);
}

/**
 * Groups of transfers one receipt was counted for: the same photo, the same
 * transaction number, or the same kept receipt, under more than one transfer.
 */
export function sharedReceipts(rows: { kind: string; refId: string; mark: string }[]): { mark: string; refs: { kind: string; refId: string }[] }[] {
  const byMark = new Map<string, Map<string, { kind: string; refId: string }>>();
  for (const row of rows) {
    if (!row.mark) continue;
    const refs = byMark.get(row.mark) ?? new Map();
    refs.set(`${row.kind}:${row.refId}`, { kind: row.kind, refId: row.refId });
    byMark.set(row.mark, refs);
  }
  const shared: { mark: string; refs: { kind: string; refId: string }[] }[] = [];
  for (const [mark, refs] of byMark) if (refs.size > 1) shared.push({ mark, refs: [...refs.values()] });
  return shared;
}

/** How heavy a finding is, for ordering: the serious first. */
export function weightOf(severity: Severity): number {
  return severity === 'HIGH' ? 3 : severity === 'MEDIUM' ? 2 : 1;
}

/** Whether the day can be signed: every serious finding has the supervisor's word. */
export function readyToSign(findings: { key: string; severity: Severity }[], decided: Set<string>): { ready: boolean; missing: number } {
  const missing = findings.filter((finding) => finding.severity === 'HIGH' && !decided.has(finding.key)).length;
  return { ready: missing === 0, missing };
}

/**
 * How sound a deal is, out of 100: each finding takes off by its weight — a
 * serious one 45, a middling one 20, a note 5. The supervisor's word counts:
 * sound takes nothing off, a mistake put right half, a breach all of it.
 */
export function dealScore(issues: { severity: Severity; verdict: Verdict | null }[]): number {
  let score = 100;
  for (const issue of issues) {
    const weight = issue.severity === 'HIGH' ? 45 : issue.severity === 'MEDIUM' ? 20 : 5;
    if (issue.verdict === 'OK') continue;
    score -= issue.verdict === 'FIXED' ? Math.round(weight / 2) : weight;
  }
  return Math.max(0, Math.min(100, score));
}
