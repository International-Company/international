import 'server-only';
import { prisma, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { HOME_CURRENCY } from '@/lib/home-currency';
import type { Actor } from './transaction.service';

/**
 * الجرد اليومي — a teller's day, sorted the way he counts it: USDT taken in,
 * USDT sent out, foreign currency bought, foreign currency sold, money put into
 * customers' wallets, remittances sent and paid out. Each kind on
 * its own, with what came in and what went out under it, and every deal of
 * that kind listed beneath.
 *
 * Read from the deals rather than the drawer: a USDT receipt paid by bank
 * moves no cash, yet it is still a receipt he made and must account for.
 * The drawer's own reading is «جرد عملياتي»; this is the work behind it.
 *
 * A deal undone later stays in its list, marked, and out of the totals — the
 * teller hunting a difference needs to see it was there. The reversal itself
 * is not listed: it is the same deal read backwards.
 */

export type CountKind =
  | 'USDT_RECEIVE'
  | 'USDT_SEND'
  | 'BUY'
  | 'SELL'
  | 'WALLET_TOPUP'
  | 'REMITTANCE_OUT'
  | 'REMITTANCE_IN'
  | 'PAYPAL_OUT'
  | 'PAYPAL_IN'
  | 'USDT_GOLD'
  | 'ATM_EXCHANGE';

export const COUNT_KINDS: CountKind[] = [
  'USDT_RECEIVE',
  'USDT_SEND',
  'BUY',
  'SELL',
  'WALLET_TOPUP',
  'REMITTANCE_OUT',
  'REMITTANCE_IN',
  'PAYPAL_OUT',
  'PAYPAL_IN',
  'USDT_GOLD',
  'ATM_EXCHANGE',
];

/** Written down by a note alone, so the note stands in for a name in the lists. */
const REMITTANCES = ['REMITTANCE_OUT', 'REMITTANCE_IN', 'PAYPAL_OUT', 'PAYPAL_IN'];

export interface CountAmount {
  currency: string;
  amount: bigint;
}

export interface CountEntry {
  id: string;
  reference: string;
  at: Date;
  status: string;
  customer: string | null;
  fromCurrency: string;
  fromAmount: bigint;
  toCurrency: string;
  toAmount: bigint;
  /** What the customer paid by transfer rather than in notes. */
  intakeBank: bigint;
  /** A remittance whose correspondent's price is still to be written. */
  pricePending: boolean;
  /** What the customer was paid by transfer rather than in notes. */
  payoutBank: bigint;
  payoutChannel: string | null;
  reversed: boolean;
}

export interface CountGroup {
  kind: CountKind;
  /** Deals that stand. */
  count: number;
  /** What the office took from the customer, per currency, deals that stand. */
  received: CountAmount[];
  /** What the office gave the customer, per currency, deals that stand. */
  paid: CountAmount[];
  entries: CountEntry[];
}

export interface DailyCount {
  from: Date;
  to: Date;
  groups: CountGroup[];
}

/** Which list a deal belongs in, or none. */
export function kindOf(type: string, fromCurrency: string): CountKind | null {
  if (
    type === 'USDT_RECEIVE' ||
    type === 'USDT_GOLD' ||
    // Drawn from the machine: its own list, the money in never the till's.
    type === 'ATM_EXCHANGE' ||
    type === 'USDT_SEND' ||
    type === 'WALLET_TOPUP' ||
    type === 'REMITTANCE_OUT' ||
    type === 'REMITTANCE_IN' ||
    type === 'PAYPAL_OUT' ||
    type === 'PAYPAL_IN'
  ) {
    return type;
  }
  // A sale only recorded is still coins out for money in: it counts with the sends.
  if (type === 'USDT_SALE') return 'USDT_SEND';
  if (type !== 'EXCHANGE') return null;
  // As the counter says it: the office buys whatever foreign currency is
  // handed over, and sells when the customer hands over shekels.
  return fromCurrency === HOME_CURRENCY ? 'SELL' : 'BUY';
}

export async function dailyCount(
  input: { from: Date; to: Date },
  actor: Actor,
  db: DbClient = prisma,
): Promise<DailyCount> {
  if (!actor.permissions.includes('exchange.transaction.view')) {
    throw errors.forbidden('exchange.transaction.view');
  }
  if (input.from > input.to) {
    throw errors.validation([{ path: 'from', message: 'The period starts after it ends' }]);
  }

  const deals = await db.transaction.findMany({
    where: {
      createdById: actor.id,
      reversalOfId: null,
      type: {
        in: [
          'EXCHANGE',
          'ATM_EXCHANGE',
          'USDT_RECEIVE',
          'USDT_GOLD',
          'USDT_SEND',
          'USDT_SALE',
          'WALLET_TOPUP',
          ...REMITTANCES,
        ],
      },
      createdAt: { gte: input.from, lte: input.to },
    },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      reference: true,
      type: true,
      status: true,
      createdAt: true,
      fromCurrency: true,
      fromAmount: true,
      toCurrency: true,
      toAmount: true,
      intakeBrokerAmount: true,
      payoutBankAmount: true,
      payoutBankChannel: true,
      counterpartyName: true,
      recipientName: true,
      notes: true,
      pricePending: true,
      customer: { select: { fullNameAr: true, fullNameEn: true } },
    },
  });

  const groups = new Map<
    CountKind,
    CountGroup & { inMap: Map<string, bigint>; outMap: Map<string, bigint> }
  >(
    COUNT_KINDS.map((kind) => [
      kind,
      { kind, count: 0, received: [], paid: [], entries: [], inMap: new Map(), outMap: new Map() },
    ]),
  );

  for (const deal of deals) {
    const kind = kindOf(deal.type, deal.fromCurrency);
    if (!kind) continue;
    const group = groups.get(kind)!;
    const reversed = deal.status === 'REVERSED';
    group.entries.push({
      id: deal.id,
      reference: deal.reference,
      at: deal.createdAt,
      status: deal.status,
      customer:
        deal.customer?.fullNameAr ||
        deal.customer?.fullNameEn ||
        deal.counterpartyName ||
        deal.recipientName ||
        (REMITTANCES.includes(deal.type) ? deal.notes : null) ||
        null,
      fromCurrency: deal.fromCurrency,
      fromAmount: deal.fromAmount,
      toCurrency: deal.toCurrency,
      toAmount: deal.toAmount,
      intakeBank: deal.intakeBrokerAmount,
      pricePending: Boolean(deal.pricePending),
      payoutBank: deal.payoutBankAmount,
      payoutChannel: deal.payoutBankChannel,
      reversed,
    });
    if (reversed) continue;
    group.count += 1;
    group.inMap.set(
      deal.fromCurrency,
      (group.inMap.get(deal.fromCurrency) ?? 0n) + deal.fromAmount,
    );
    // A price not yet written is not a figure yet: the sum it is held at would overstate it.
    if (!deal.pricePending) {
      group.outMap.set(deal.toCurrency, (group.outMap.get(deal.toCurrency) ?? 0n) + deal.toAmount);
    }
  }

  const list = (map: Map<string, bigint>): CountAmount[] =>
    [...map.entries()]
      .map(([currency, amount]) => ({ currency, amount }))
      .sort((a, b) => a.currency.localeCompare(b.currency));

  return {
    from: input.from,
    to: input.to,
    groups: [...groups.values()].map(({ inMap, outMap, ...group }) => ({
      ...group,
      received: list(inMap),
      paid: list(outMap),
    })),
  };
}
