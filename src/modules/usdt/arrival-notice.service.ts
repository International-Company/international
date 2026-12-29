import 'server-only';
import { prisma, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import * as settings from '@/modules/settings/settings.service';
import { canWorkDesk } from '@/modules/bank/bank.service';
import { getById } from '@/modules/exchange/transaction.service';
import { formatFigure } from '@/modules/whatsapp/report-command';
import { whenOf } from '@/modules/whatsapp/usdt-receipt-image';
import { networkLabel } from '@/lib/network-label';
import type { Actor } from '@/modules/treasury/shift.service';
import { usdtNoticeImage } from './notice-image';
import { explorerLinks } from './sync.service';

/**
 * The notice of the USDT a deal was paid with: what the network's API, or
 * Binance's, said of each transfer behind it. Read from what was kept when it
 * arrived, so a deal of any age has one and nothing is asked of the API again.
 */

const TAKEN_IN = ['USDT_RECEIVE', 'USDT_GOLD'];
/** Written on the first deal of a transfer split in two. */
const FIRST_PART = 'الحركة 1 من 2';

interface Deal {
  id: string;
  type: string;
  notes: string | null;
  createdAt: Date;
}

/** Every transfer that paid for this deal, oldest first. None for a deal that took no USDT in. */
export async function noticesOf(deal: Deal, db: DbClient = prisma) {
  if (!TAKEN_IN.includes(deal.type)) return [];
  const include = { wallet: { select: { label: true, labelAr: true, minConfirmations: true } } } as const;
  const rows = await db.chainTransaction.findMany({
    where: {
      direction: 'IN',
      OR: [{ linkedTransactionId: deal.id }, { mergedTransactionId: deal.id }, { splitTransactionId: deal.id }],
    },
    include,
    orderBy: { firstSeenAt: 'asc' },
  });

  // A first part recorded before the transfer kept its deal: named in the log of that moment.
  if (rows.length === 0 && deal.notes?.includes(FIRST_PART)) {
    const near = 10 * 60_000;
    const entry = await db.auditLog.findFirst({
      where: {
        module: 'usdt',
        entityType: 'ChainTransaction',
        at: { gte: new Date(deal.createdAt.getTime() - near), lte: new Date(deal.createdAt.getTime() + near) },
        afterData: { contains: deal.id },
      },
      select: { entityId: true },
    });
    const row = entry?.entityId ? await db.chainTransaction.findUnique({ where: { id: entry.entityId }, include }) : null;
    if (row) rows.push(row);
  }

  // What the deal was recorded at, in the money paid out for it: one figure, the deal's own.
  const value = rows.length
    ? await db.transaction.findUnique({ where: { id: deal.id }, select: { toAmount: true, toCurrency: true } })
    : null;
  const recorded = value && value.toAmount > 0n ? { amount: value.toAmount, currency: value.toCurrency } : null;

  return rows.map((row) => {
    const split = row.splitSettled > 0n;
    const second = split && row.linkedTransactionId === deal.id;
    const explorer = explorerLinks(row.network, row.txHash, []);
    return {
      id: row.id,
      txHash: row.txHash,
      network: row.network,
      fromAddress: row.fromAddress,
      toAddress: row.toAddress,
      amount: row.amount,
      tokenSymbol: row.tokenSymbol,
      blockNumber: row.blockNumber,
      at: row.blockTimestamp ?? row.firstSeenAt,
      confirmed: row.status === 'CONFIRMED',
      confirmations: row.confirmations,
      wallet: { label: row.wallet.label, labelAr: row.wallet.labelAr },
      /** A transfer paid out as two deals: which this is, and the coins that are its own. */
      part: split ? { number: second ? 2 : 1, amount: second ? row.amount - row.splitSettled : row.splitSettled } : null,
      explorer: { tx: explorer.tx, name: explorer.name },
      recorded,
    };
  });
}

/** One of them as a picture, to whoever may read the deal. */
export async function noticeImage(dealId: string, transferId: string, actor: Actor): Promise<Buffer> {
  if (!canWorkDesk(actor)) await getById(dealId, actor);
  const deal = await prisma.transaction.findUnique({
    where: { id: dealId },
    select: { id: true, type: true, notes: true, createdAt: true },
  });
  if (!deal) throw errors.notFound('Transaction', dealId);
  const notice = (await noticesOf(deal)).find((entry) => entry.id === transferId);
  if (!notice) throw errors.notFound('ChainTransaction', transferId);
  return pictureOf(notice, (await settings.getString('company.name.ar').catch(() => '')).trim());
}

/** Every notice of a deal as a picture, oldest first: for the customer's own group. */
export async function noticePictures(deal: Deal): Promise<Buffer[]> {
  const notices = await noticesOf(deal);
  if (notices.length === 0) return [];
  const office = (await settings.getString('company.name.ar').catch(() => '')).trim();
  return notices.map((notice) => pictureOf(notice, office));
}

function pictureOf(notice: Awaited<ReturnType<typeof noticesOf>>[number], office: string): Buffer {
  return usdtNoticeImage({
    office,
    amount: formatFigure(notice.amount),
    token: notice.tokenSymbol,
    network: networkLabel(notice.network),
    confirmed: notice.confirmed,
    part: notice.part && { number: notice.part.number, amount: formatFigure(notice.part.amount) },
    recorded: notice.recorded && { amount: formatFigure(notice.recorded.amount), currency: notice.recorded.currency },
    from: notice.fromAddress,
    to: notice.toAddress,
    hash: notice.txHash,
    block: notice.blockNumber === null ? null : notice.blockNumber.toLocaleString('en-US'),
    when: whenOf(notice.at),
  });
}
