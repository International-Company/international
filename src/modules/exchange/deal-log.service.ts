import 'server-only';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/core/db/prisma';
import { wordsIn } from '@/core/db/search';
import type { Actor } from './transaction.service';
import { formatFigure } from '@/modules/whatsapp/report-command';
import { rateText } from '@/modules/tiktok/tiktok-message';
import {
  CATEGORIES,
  CATEGORY_KEYS,
  categoryOf,
  isTransactionStatus,
  type Category,
} from './transaction-types';

/**
 * The teller's log of their own work: every deal, and the TikTok withdrawals
 * beside them, in one list.
 *
 * The work screens used to end in a short list of the latest; that list lives
 * here now, with the rest of the teller's history, sorted into the office's
 * words — صرافة، حوالات، يواس، تيكتوك — and filtered by period, state, currency
 * and what was typed.
 *
 * A TikTok withdrawal is not a transaction: it has its own table and is deleted
 * by a mark rather than reversed. It is shown as one here, POSTED while it
 * stands and REVERSED once deleted, so that one state filter covers both.
 *
 * Read only. The reversing rows an undo leaves are not listed: the deal they
 * undid shows as REVERSED, which is what the teller looks for.
 */

export type LogTab = 'ALL' | Category | 'TIKTOK';
export const LOG_TABS: LogTab[] = ['ALL', ...CATEGORY_KEYS, 'TIKTOK'];

export function isLogTab(value: string): value is LogTab {
  return (LOG_TABS as string[]).includes(value);
}

export interface LogFilter {
  tab?: LogTab;
  status?: string;
  currency?: string;
  search?: string;
  from?: Date;
  to?: Date;
  /** One person's work only; for those who see everyone's. */
  tellerId?: string;
  page?: number;
  pageSize?: number;
}

export interface LogRow {
  kind: 'deal' | 'tiktok';
  id: string;
  reference: string | null;
  /** The transaction's type, or TIKTOK. */
  type: string;
  status: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  createdAt: Date;
  createdBy: { fullNameAr: string; fullNameEn: string };
  /** Whom it was for, as the teller would recognise it. */
  name: string | null;
  account: string | null;
  tiktok?: {
    channel: string;
    rateText: string | null;
    egpText: string | null;
    photos: { id: string }[];
    deleted: boolean;
  };
}

export interface LogTotal {
  currency: string;
  received: string;
  paid: string;
}

const seesAll = (actor: Actor) => actor.permissions.includes('exchange.transaction.viewAll');

/** How far into a merged list one page may reach: the "all" tab reads both sources to there. */
const MAX_REACH = 2000;

function dealWhere(filter: LogFilter, actor: Actor, withTab: boolean): Prisma.TransactionWhereInput {
  const and: Prisma.TransactionWhereInput[] = [{ reversalOfId: null }];
  if (!seesAll(actor)) and.push({ createdById: actor.id });
  else if (filter.tellerId) and.push({ createdById: filter.tellerId });
  if (withTab && filter.tab && filter.tab !== 'ALL' && filter.tab !== 'TIKTOK') {
    and.push({ type: { in: [...CATEGORIES[filter.tab]] } });
  }
  if (filter.status && isTransactionStatus(filter.status)) and.push({ status: filter.status });
  if (filter.currency) and.push({ OR: [{ fromCurrency: filter.currency }, { toCurrency: filter.currency }] });
  if (filter.from || filter.to) {
    and.push({ createdAt: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lte: filter.to } : {}) } });
  }
  const typed = filter.search?.trim();
  if (typed) {
    const digits = /^[\d\s+\-٠-٩]+$/.test(typed)
      ? typed.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, '')
      : '';
    and.push(
      wordsIn<Prisma.TransactionWhereInput>(digits || typed, [
        (match) => ({ reference: match }),
        (match) => ({ counterpartyName: match }),
        (match) => ({ counterpartyPhone: match }),
        (match) => ({ recipientName: match }),
        (match) => ({ recipientPhone: match }),
        (match) => ({ payoutAccount: match }),
        (match) => ({ customer: { fullNameEn: match } }),
        (match) => ({ customer: { fullNameAr: match } }),
        (match) => ({ customer: { code: match } }),
        (match) => ({ customer: { phone: match } }),
      ]),
    );
  }
  return { AND: and };
}

/** A withdrawal paid out in shekels moves ILS as well as the currency it came in. */
function tiktokWhere(filter: LogFilter, actor: Actor): Prisma.TiktokWithdrawalWhereInput {
  const and: Prisma.TiktokWithdrawalWhereInput[] = [];
  if (!seesAll(actor)) and.push({ createdById: actor.id });
  else if (filter.tellerId) and.push({ createdById: filter.tellerId });
  if (filter.status === 'REVERSED') and.push({ deletedAt: { not: null } });
  else if (filter.status === 'POSTED') and.push({ deletedAt: null });
  else if (filter.status) and.push({ id: '' }); // No withdrawal waits on a transfer.
  if (filter.currency) {
    and.push({
      OR: [
        { currency: filter.currency },
        ...(filter.currency === 'ILS' ? [{ payoutAmount: { gt: 0n } }] : []),
      ],
    });
  }
  if (filter.from || filter.to) {
    and.push({ createdAt: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lte: filter.to } : {}) } });
  }
  const typed = filter.search?.trim();
  if (typed) {
    and.push(
      wordsIn<Prisma.TiktokWithdrawalWhereInput>(typed, [
        (match) => ({ beneficiaryName: match }),
        (match) => ({ account: match }),
        (match) => ({ recipient: match }),
        (match) => ({ channel: match }),
      ]),
    );
  }
  return { AND: and };
}

const dealSelect = {
  id: true,
  reference: true,
  type: true,
  status: true,
  fromCurrency: true,
  fromAmount: true,
  toCurrency: true,
  toAmount: true,
  createdAt: true,
  recipientName: true,
  counterpartyName: true,
  payoutAccount: true,
  customer: { select: { fullNameAr: true, fullNameEn: true } },
  createdBy: { select: { fullNameAr: true, fullNameEn: true } },
} satisfies Prisma.TransactionSelect;

const tiktokSelect = {
  id: true,
  currency: true,
  amount: true,
  rate: true,
  payoutAmount: true,
  cashAmount: true,
  egpAmount: true,
  account: true,
  beneficiaryName: true,
  channel: true,
  createdAt: true,
  deletedAt: true,
  createdBy: { select: { fullNameAr: true, fullNameEn: true } },
  photos: { select: { id: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.TiktokWithdrawalSelect;

type DealPick = Prisma.TransactionGetPayload<{ select: typeof dealSelect }>;
type TiktokPick = Prisma.TiktokWithdrawalGetPayload<{ select: typeof tiktokSelect }>;

function dealRow(row: DealPick): LogRow {
  return {
    kind: 'deal',
    id: row.id,
    reference: row.reference,
    type: row.type,
    status: row.status,
    fromCurrency: row.fromCurrency,
    fromAmount: row.fromAmount.toString(),
    toCurrency: row.toCurrency,
    toAmount: row.toAmount.toString(),
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    name:
      row.recipientName?.trim() ||
      row.customer?.fullNameAr?.trim() ||
      row.customer?.fullNameEn?.trim() ||
      row.counterpartyName?.trim() ||
      null,
    account: row.payoutAccount,
  };
}

function tiktokRow(row: TiktokPick): LogRow {
  const shekels = row.payoutAmount > 0n;
  return {
    kind: 'tiktok',
    id: row.id,
    reference: null,
    type: 'TIKTOK',
    status: row.deletedAt ? 'REVERSED' : 'POSTED',
    fromCurrency: row.currency,
    fromAmount: row.amount.toString(),
    toCurrency: shekels ? 'ILS' : row.currency,
    toAmount: (shekels ? row.payoutAmount : row.amount).toString(),
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    name: row.beneficiaryName.trim() || null,
    account: row.account || null,
    tiktok: {
      channel:
        row.cashAmount >= row.payoutAmount && row.cashAmount > 0n
          ? 'نقدي'
          : row.cashAmount > 0n
            ? `${row.channel} + نقدي`
            : row.channel,
      rateText: row.rate > 0n ? rateText(row.rate) : null,
      egpText: row.egpAmount ? formatFigure(row.egpAmount) : null,
      photos: row.photos,
      deleted: row.deletedAt !== null,
    },
  };
}

export async function dealLog(filter: LogFilter, actor: Actor) {
  const tab = filter.tab ?? 'ALL';
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 25));
  const skip = (page - 1) * pageSize;

  const deals = dealWhere(filter, actor, true);
  const dealsAnyTab = dealWhere(filter, actor, false);
  const tiktoks = tiktokWhere(filter, actor);
  const wantDeals = tab !== 'TIKTOK';
  const wantTiktok = tab === 'ALL' || tab === 'TIKTOK';

  // How many of each, under the same filters: the tabs say it.
  const [byType, tiktokCount] = await Promise.all([
    prisma.transaction.groupBy({ by: ['type'], where: dealsAnyTab, _count: { _all: true } }),
    prisma.tiktokWithdrawal.count({ where: tiktoks }),
  ]);
  const counts = Object.fromEntries(LOG_TABS.map((key) => [key, 0])) as Record<LogTab, number>;
  for (const group of byType) {
    const category = categoryOf(group.type);
    if (category) counts[category] += group._count._all;
    counts.ALL += group._count._all;
  }
  counts.TIKTOK = tiktokCount;
  counts.ALL += tiktokCount;
  const total = counts[tab];

  // The page itself. One source is read where it is; both are merged by time.
  let rows: LogRow[];
  if (!wantTiktok) {
    const found = await prisma.transaction.findMany({ where: deals, orderBy: { createdAt: 'desc' }, skip, take: pageSize, select: dealSelect });
    rows = found.map(dealRow);
  } else if (!wantDeals) {
    const found = await prisma.tiktokWithdrawal.findMany({ where: tiktoks, orderBy: { createdAt: 'desc' }, skip, take: pageSize, select: tiktokSelect });
    rows = found.map(tiktokRow);
  } else {
    const reach = Math.min(MAX_REACH, skip + pageSize);
    const [a, b] = await Promise.all([
      prisma.transaction.findMany({ where: deals, orderBy: { createdAt: 'desc' }, take: reach, select: dealSelect }),
      prisma.tiktokWithdrawal.findMany({ where: tiktoks, orderBy: { createdAt: 'desc' }, take: reach, select: tiktokSelect }),
    ]);
    rows = [...a.map(dealRow), ...b.map(tiktokRow)]
      .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
      .slice(skip, skip + pageSize);
  }

  // What came in and what went out, per currency, leaving out what was undone.
  const sums = new Map<string, { received: bigint; paid: bigint }>();
  const add = (currency: string, side: 'received' | 'paid', amount: bigint | null | undefined) => {
    if (!amount) return;
    const entry = sums.get(currency) ?? { received: 0n, paid: 0n };
    entry[side] += amount;
    sums.set(currency, entry);
  };
  if (wantDeals) {
    const standing: Prisma.TransactionWhereInput = { AND: [deals, { status: { not: 'REVERSED' } }] };
    const [ins, outs] = await Promise.all([
      prisma.transaction.groupBy({ by: ['fromCurrency'], where: standing, _sum: { fromAmount: true } }),
      prisma.transaction.groupBy({ by: ['toCurrency'], where: standing, _sum: { toAmount: true } }),
    ]);
    for (const group of ins) add(group.fromCurrency, 'received', group._sum.fromAmount);
    for (const group of outs) add(group.toCurrency, 'paid', group._sum.toAmount);
  }
  if (wantTiktok) {
    const standing: Prisma.TiktokWithdrawalWhereInput = { AND: [tiktoks, { deletedAt: null }] };
    const [ins, outs] = await Promise.all([
      prisma.tiktokWithdrawal.groupBy({ by: ['currency'], where: standing, _sum: { amount: true } }),
      prisma.tiktokWithdrawal.aggregate({ where: { AND: [standing, { payoutAmount: { gt: 0n } }] }, _sum: { payoutAmount: true } }),
    ]);
    for (const group of ins) add(group.currency, 'received', group._sum.amount);
    add('ILS', 'paid', outs._sum.payoutAmount);
  }
  const totals: LogTotal[] = [...sums.entries()]
    .map(([currency, sum]) => ({ currency, received: sum.received.toString(), paid: sum.paid.toString() }))
    .sort((x, y) => x.currency.localeCompare(y.currency));

  return {
    rows,
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    counts,
    totals,
    /** The "all" tab reads both sources only this far back. */
    capped: tab === 'ALL' && skip + pageSize > MAX_REACH,
  };
}

/**
 * The log as a file: every row the filters leave, up to the same reach the
 * screen has, newest first, with the screen's own totals and counts, so the
 * paper and the page never disagree about a figure.
 */
export async function dealLogPrint(filter: LogFilter, actor: Actor) {
  const head = await dealLog({ ...filter, page: 1, pageSize: 1 }, actor);
  const tab = filter.tab ?? 'ALL';
  const [deals, tiktoks] = await Promise.all([
    tab === 'TIKTOK'
      ? []
      : prisma.transaction.findMany({ where: dealWhere(filter, actor, true), orderBy: { createdAt: 'desc' }, take: MAX_REACH, select: dealSelect }),
    tab === 'ALL' || tab === 'TIKTOK'
      ? prisma.tiktokWithdrawal.findMany({ where: tiktokWhere(filter, actor), orderBy: { createdAt: 'desc' }, take: MAX_REACH, select: tiktokSelect })
      : [],
  ]);
  const rows = [...deals.map(dealRow), ...tiktoks.map(tiktokRow)]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, MAX_REACH);
  return { rows, totals: head.totals, total: head.total, capped: head.total > rows.length };
}

/**
 * The notices the log's rows carry, for the file with notices: what came in —
 * the customer's payment, the notice of a remittance from abroad, a TikTok
 * withdrawal's photos — and what went out, the bank's receipt of the transfer
 * the office made. Photos of a beneficiary or of an address are not notices and
 * are left out. Each picture is named by a reference the print's image route
 * reads back, so the page carries links rather than the bytes.
 */
export interface RowNotices {
  received: string[];
  delivered: string[];
}

/** How many rows the file with notices holds: each brings its pictures. */
export const NOTICES_REACH = 300;

const RECEIVED_PROOFS = ['PAYMENT', 'NOTICE'];
const DELIVERED_PROOFS = ['TRANSFER', 'DELIVERY'];

export async function noticesOf(rows: LogRow[]): Promise<Map<string, RowNotices>> {
  const dealIds = rows.filter((row) => row.kind === 'deal').map((row) => row.id);
  const tiktokIds = rows.filter((row) => row.kind === 'tiktok').map((row) => row.id);
  const found = new Map<string, RowNotices>();
  const entry = (key: string) => {
    const at = found.get(key) ?? { received: [], delivered: [] };
    found.set(key, at);
    return at;
  };

  const [proofs, extras, withdrawals, receipts] = await Promise.all([
    dealIds.length
      ? prisma.transactionProof.findMany({
          where: { transactionId: { in: dealIds }, kind: { in: [...RECEIVED_PROOFS, ...DELIVERED_PROOFS] } },
          orderBy: { createdAt: 'asc' },
          select: { id: true, kind: true, transactionId: true },
        })
      : [],
    tiktokIds.length
      ? prisma.tiktokPhoto.findMany({
          where: { withdrawalId: { in: tiktokIds } },
          orderBy: { createdAt: 'asc' },
          select: { id: true, withdrawalId: true },
        })
      : [],
    tiktokIds.length
      ? prisma.tiktokWithdrawal.findMany({ where: { id: { in: tiktokIds } }, select: { id: true, receiptId: true } })
      : [],
    tiktokIds.length
      ? prisma.transferReceipt.findMany({
          where: { kind: 'tiktok', refId: { in: tiktokIds } },
          orderBy: { createdAt: 'asc' },
          select: { refId: true, imageId: true },
        })
      : [],
  ]);

  // A USDT taken in: the receipt the customer is sent, drawn again, first among what came in.
  for (const row of rows) {
    if (row.kind === 'deal' && row.type === 'USDT_RECEIVE' && row.status !== 'REVERSED') entry(`deal:${row.id}`).received.push(`u_${row.id}`);
  }
  for (const proof of proofs) {
    const at = entry(`deal:${proof.transactionId}`);
    (DELIVERED_PROOFS.includes(proof.kind) ? at.delivered : at.received).push(`p_${proof.id}`);
  }
  for (const id of tiktokIds) entry(`tiktok:${id}`).received.push(`t_${id}`);
  for (const photo of extras) entry(`tiktok:${photo.withdrawalId}`).received.push(`x_${photo.id}`);
  for (const row of withdrawals) {
    if (row.receiptId) entry(`tiktok:${row.id}`).delivered.push(`c_${row.id}_${row.receiptId}`);
  }
  for (const receipt of receipts) {
    const at = entry(`tiktok:${receipt.refId}`);
    const ref = `c_${receipt.refId}_${receipt.imageId}`;
    if (!at.delivered.includes(ref)) at.delivered.push(ref);
  }
  return found;
}

/**
 * One picture of the file with notices, by the reference `noticesOf` gave it.
 * A bank receipt is a chat image: it is served only when it is the receipt of
 * the withdrawal the reference names, so no other picture can be read this way.
 */
export async function noticeImage(ref: string): Promise<{ data: Uint8Array; mimeType: string } | null> {
  const [kind, first, second] = ref.split('_');
  if (!first) return null;
  if (kind === 'p') {
    const proof = await prisma.transactionProof.findFirst({
      where: { id: first, kind: { in: [...RECEIVED_PROOFS, ...DELIVERED_PROOFS] } },
      select: { data: true, mimeType: true },
    });
    return proof;
  }
  if (kind === 'u') {
    const { usdtReceiptPicture } = await import('@/modules/whatsapp/usdt-receipt');
    const png = await usdtReceiptPicture(first);
    return png ? { data: new Uint8Array(png), mimeType: 'image/png' } : null;
  }
  if (kind === 't') {
    return prisma.tiktokWithdrawal.findUnique({ where: { id: first }, select: { data: true, mimeType: true } });
  }
  if (kind === 'x') {
    return prisma.tiktokPhoto.findUnique({ where: { id: first }, select: { data: true, mimeType: true } });
  }
  if (kind === 'c' && second) {
    const [withdrawal, listed] = await Promise.all([
      prisma.tiktokWithdrawal.findUnique({ where: { id: first }, select: { receiptId: true } }),
      prisma.transferReceipt.findFirst({ where: { kind: 'tiktok', refId: first, imageId: second }, select: { id: true } }),
    ]);
    if (withdrawal?.receiptId !== second && !listed) return null;
    return prisma.chatImage.findUnique({ where: { id: second }, select: { data: true, mimeType: true } });
  }
  return null;
}
