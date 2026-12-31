import 'server-only';
import { prisma, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { containsInsensitive } from '@/core/db/search';
import { divideRounded, MONEY_FACTOR } from '@/core/money/money';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';

/**
 * A customer's USDT file: everything the counter knows about them in one place —
 * who they are, the addresses they send from and are sent to, where they are
 * paid, their own groups, what they have done with the office and at what price.
 *
 * Read only: nothing here writes, and every figure is worked out from the deals
 * themselves, so the file can never disagree with the record.
 */

/** Coins taken in from the customer. */
export const IN_TYPES = ['USDT_RECEIVE'] as const;
/** Coins the customer bought: sent by the teller, or from the office's wallet. */
export const OUT_TYPES = ['USDT_SALE', 'USDT_SEND'] as const;
export const USDT_TYPES = [...IN_TYPES, ...OUT_TYPES] as const;

/** A deal that stands: neither undone nor the entry undoing another. */
const STANDING = { status: { not: 'REVERSED' }, reversalOfId: null } as const;

export interface PricePoint {
  currency: string;
  /** What one coin went for, scaled 1e8, on the latest deal. */
  last: bigint;
  /** The average over the latest deals, weighted by their coins. */
  average: bigint;
  /** How many deals the average is over. */
  deals: number;
  lastAt: Date;
}

/**
 * What one coin went for on each deal, by currency: the latest, and the average
 * of the latest ten weighted by their coins — a big deal says more about the
 * customer's price than a small one. Pure: the rule is pinned by tests.
 */
export function usualPrices(deals: { coins: bigint; money: bigint; currency: string; at: Date }[], window = 10): PricePoint[] {
  const byCurrency = new Map<string, { coins: bigint; money: bigint; currency: string; at: Date }[]>();
  for (const deal of [...deals].sort((a, b) => b.at.getTime() - a.at.getTime())) {
    if (deal.coins <= 0n || deal.money <= 0n) continue;
    const list = byCurrency.get(deal.currency) ?? [];
    if (list.length < window) list.push(deal);
    byCurrency.set(deal.currency, list);
  }
  return [...byCurrency.entries()]
    .map(([currency, list]) => {
      const coins = list.reduce((sum, deal) => sum + deal.coins, 0n);
      const money = list.reduce((sum, deal) => sum + deal.money, 0n);
      const latest = list[0]!;
      return {
        currency,
        last: divideRounded(latest.money * MONEY_FACTOR, latest.coins),
        average: divideRounded(money * MONEY_FACTOR, coins),
        deals: list.length,
        lastAt: latest.at,
      };
    })
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
}

/** Sums by currency, as the file shows them: the largest first. */
function byCurrency(rows: { currency: string; amount: bigint }[]): { currency: string; amount: bigint }[] {
  const sums = new Map<string, bigint>();
  for (const row of rows) sums.set(row.currency, (sums.get(row.currency) ?? 0n) + row.amount);
  return [...sums.entries()].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => (b.amount > a.amount ? 1 : -1));
}

const DEAL_SELECT = {
  id: true,
  reference: true,
  type: true,
  status: true,
  createdAt: true,
  fromAmount: true,
  fromCurrency: true,
  toAmount: true,
  toCurrency: true,
  payoutCashAmount: true,
  payoutBankAmount: true,
  payoutBankChannel: true,
  transferConfirmedAt: true,
  approvalState: true,
  payoutAddress: true,
  createdById: true,
  createdBy: { select: { fullNameAr: true } },
} as const;

export async function usdtProfile(customerId: string, db: DbClient = prisma) {
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      code: true,
      fullNameAr: true,
      fullNameEn: true,
      phone: true,
      altPhone: true,
      kycStatus: true,
      riskLevel: true,
      isBlocked: true,
      blockReason: true,
      createdAt: true,
    },
  });
  if (!customer) throw errors.notFound('Customer', customerId);

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const [deals, recent, wallets, shared, payouts, links] = await Promise.all([
    // Every standing deal, the figures only: a customer has hundreds at most.
    db.transaction.findMany({
      where: { customerId, type: { in: [...USDT_TYPES] }, ...STANDING },
      select: { type: true, createdAt: true, fromAmount: true, fromCurrency: true, toAmount: true, toCurrency: true, payoutAddress: true },
      orderBy: { createdAt: 'desc' },
      take: 5000,
    }),
    db.transaction.findMany({
      where: { customerId, type: { in: [...USDT_TYPES] }, reversalOfId: null },
      select: DEAL_SELECT,
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    db.customerWallet.findMany({
      where: { customerId },
      orderBy: { lastSeenAt: 'desc' },
      select: { id: true, network: true, address: true, timesSeen: true, firstSeenAt: true, lastSeenAt: true },
    }),
    db.sharedAddress.findMany({ select: { network: true, address: true } }),
    db.customerPayout.findMany({
      where: { customerId },
      orderBy: [{ isDefault: 'desc' }, { lastUsedAt: 'desc' }],
      select: { id: true, channel: true, account: true, isDefault: true, timesUsed: true, lastUsedAt: true },
    }),
    db.customerGroup.findMany({ where: { customerId }, orderBy: { createdAt: 'asc' }, select: { chat: true, createdAt: true } }),
  ]);

  const chats = links.length
    ? await db.tellerChat.findMany({
        where: { ownerId: OFFICE_OWNER, chat: { in: links.map((link) => link.chat) } },
        select: { id: true, chat: true, name: true, lastMessageAt: true },
      })
    : [];

  const incoming = deals.filter((deal) => (IN_TYPES as readonly string[]).includes(deal.type));
  const outgoing = deals.filter((deal) => (OUT_TYPES as readonly string[]).includes(deal.type));
  const sharedKeys = new Set(shared.map((row) => `${row.network}\u0000${row.address}`));

  // Where the coins they bought went, from the deals: the newest first, each once.
  const sentTo = new Map<string, { address: string; times: number; lastAt: Date }>();
  for (const deal of outgoing) {
    const address = deal.payoutAddress?.trim();
    if (!address) continue;
    const seen = sentTo.get(address);
    if (seen) seen.times += 1;
    else sentTo.set(address, { address, times: 1, lastAt: deal.createdAt });
  }

  return {
    customer,
    totals: {
      in: {
        deals: incoming.length,
        coins: incoming.reduce((sum, deal) => sum + deal.fromAmount, 0n),
        paid: byCurrency(incoming.map((deal) => ({ currency: deal.toCurrency, amount: deal.toAmount }))),
        thisMonth: incoming.filter((deal) => deal.createdAt >= monthStart).reduce((sum, deal) => sum + deal.fromAmount, 0n),
      },
      out: {
        deals: outgoing.length,
        coins: outgoing.reduce((sum, deal) => sum + deal.toAmount, 0n),
        paid: byCurrency(outgoing.map((deal) => ({ currency: deal.fromCurrency, amount: deal.fromAmount }))),
        thisMonth: outgoing.filter((deal) => deal.createdAt >= monthStart).reduce((sum, deal) => sum + deal.toAmount, 0n),
      },
      firstAt: deals.at(-1)?.createdAt ?? null,
      lastAt: deals[0]?.createdAt ?? null,
    },
    prices: {
      // What the office paid them per coin, and what they paid the office.
      in: usualPrices(incoming.map((deal) => ({ coins: deal.fromAmount, money: deal.toAmount, currency: deal.toCurrency, at: deal.createdAt }))),
      out: usualPrices(outgoing.map((deal) => ({ coins: deal.toAmount, money: deal.fromAmount, currency: deal.fromCurrency, at: deal.createdAt }))),
    },
    addresses: {
      from: wallets.map((wallet) => ({ ...wallet, shared: sharedKeys.has(`${wallet.network}\u0000${wallet.address}`) })),
      to: [...sentTo.values()].slice(0, 20),
    },
    payouts,
    groups: links.map((link) => {
      const chat = chats.find((row) => row.chat === link.chat);
      return { chatId: chat?.id ?? null, name: chat?.name ?? null, lastMessageAt: chat?.lastMessageAt ?? null, linkedAt: link.createdAt };
    }),
    recent,
  };
}

/**
 * The customers who have dealt in USDT, the latest first: each with how much
 * they brought and bought, and when they were last in. A search looks through
 * every customer by name, code or number.
 */
export async function usdtCustomers(search: string | null, db: DbClient = prisma) {
  const term = search?.trim() || null;
  const matching = term
    ? await db.customer.findMany({
        where: {
          OR: [
            { code: containsInsensitive(term) },
            { fullNameAr: containsInsensitive(term) },
            { fullNameEn: containsInsensitive(term) },
            { phone: containsInsensitive(term) },
            { altPhone: containsInsensitive(term) },
          ],
        },
        select: { id: true },
        take: 200,
      })
    : null;
  const scope = matching ? { customerId: { in: matching.map((row) => row.id) } } : { customerId: { not: null } };

  const [incoming, outgoing] = await Promise.all([
    db.transaction.groupBy({
      by: ['customerId'],
      where: { ...scope, type: { in: [...IN_TYPES] }, ...STANDING },
      _count: { _all: true },
      _sum: { fromAmount: true },
      _max: { createdAt: true },
    }),
    db.transaction.groupBy({
      by: ['customerId'],
      where: { ...scope, type: { in: [...OUT_TYPES] }, ...STANDING },
      _count: { _all: true },
      _sum: { toAmount: true },
      _max: { createdAt: true },
    }),
  ]);

  const rows = new Map<string, { inDeals: number; inCoins: bigint; outDeals: number; outCoins: bigint; lastAt: Date | null }>();
  const later = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a > b ? a : b);
  for (const row of incoming) {
    if (!row.customerId) continue;
    rows.set(row.customerId, { inDeals: row._count._all, inCoins: row._sum.fromAmount ?? 0n, outDeals: 0, outCoins: 0n, lastAt: row._max.createdAt });
  }
  for (const row of outgoing) {
    if (!row.customerId) continue;
    const seen = rows.get(row.customerId) ?? { inDeals: 0, inCoins: 0n, outDeals: 0, outCoins: 0n, lastAt: null };
    seen.outDeals = row._count._all;
    seen.outCoins = row._sum.toAmount ?? 0n;
    seen.lastAt = later(seen.lastAt, row._max.createdAt);
    rows.set(row.customerId, seen);
  }

  const ids = [...rows.entries()]
    .sort((a, b) => (b[1].lastAt?.getTime() ?? 0) - (a[1].lastAt?.getTime() ?? 0))
    // The whole directory: the screen searches it as the teller types, with no wait.
    .slice(0, 3000)
    .map(([id]) => id);
  const [customers, groups] = await Promise.all([
    db.customer.findMany({
      where: { id: { in: ids } },
      select: { id: true, code: true, fullNameAr: true, fullNameEn: true, phone: true, isBlocked: true },
    }),
    db.customerGroup.groupBy({ by: ['customerId'], where: { customerId: { in: ids } }, _count: { _all: true } }),
  ]);
  return ids.flatMap((id) => {
    const customer = customers.find((row) => row.id === id);
    if (!customer) return [];
    return [{ ...customer, ...rows.get(id)!, groups: groups.find((row) => row.customerId === id)?._count._all ?? 0 }];
  });
}

/** A day key as typed in a date field: 2026-12-31. */
export const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A customer's USDT statement for the days chosen, both ends included, in the
 * office's own days: every deal that stands, oldest first, and what came in
 * and went out over them. Undone deals are left out — the customer is shown
 * what happened, not what was put right.
 */
export async function usdtStatement(customerId: string, from: string, to: string, db: DbClient = prisma) {
  if (!DAY_KEY.test(from) || !DAY_KEY.test(to) || from > to) {
    throw errors.precondition('Choose the days of the statement', 'errors.statementDays');
  }
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: { id: true, code: true, fullNameAr: true, fullNameEn: true, phone: true },
  });
  if (!customer) throw errors.notFound('Customer', customerId);
  const { dayRange } = await import('@/modules/internal-audit/review.service');
  const start = dayRange(from).from;
  const end = dayRange(to).to;
  const rows = await db.transaction.findMany({
    where: { customerId, type: { in: [...USDT_TYPES] }, ...STANDING, createdAt: { gte: start, lt: end } },
    select: {
      id: true,
      reference: true,
      type: true,
      createdAt: true,
      fromAmount: true,
      fromCurrency: true,
      toAmount: true,
      toCurrency: true,
      payoutBankAmount: true,
      payoutBankChannel: true,
      transferConfirmedAt: true,
      payoutAddress: true,
    },
    orderBy: { createdAt: 'asc' },
    take: 2000,
  });
  const lines = rows.map((row) => {
    const incoming = (IN_TYPES as readonly string[]).includes(row.type);
    const coins = incoming ? row.fromAmount : row.toAmount;
    const money = incoming ? { amount: row.toAmount, currency: row.toCurrency } : { amount: row.fromAmount, currency: row.fromCurrency };
    return {
      id: row.id,
      reference: row.reference,
      type: row.type,
      incoming,
      at: row.createdAt,
      coins,
      money,
      price: coins > 0n ? divideRounded(money.amount * MONEY_FACTOR, coins) : 0n,
      // Paid to their account and not sent yet: said, so the statement is not read as settled.
      pending: incoming && row.payoutBankAmount > 0n && !row.transferConfirmedAt,
      channel: incoming ? row.payoutBankChannel : null,
    };
  });
  return {
    customer,
    from,
    to,
    lines,
    totals: {
      coinsIn: lines.filter((line) => line.incoming).reduce((sum, line) => sum + line.coins, 0n),
      coinsOut: lines.filter((line) => !line.incoming).reduce((sum, line) => sum + line.coins, 0n),
      paidToThem: byCurrency(lines.filter((line) => line.incoming).map((line) => line.money)),
      paidByThem: byCurrency(lines.filter((line) => !line.incoming).map((line) => line.money)),
    },
  };
}
