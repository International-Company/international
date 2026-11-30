import 'server-only';
import { prisma } from '@/core/db/prisma';

/**
 * إشعارات بنك — every receipt the transfers carry, in one place, newest
 * first, to be found again when someone asks about one: by the beneficiary's
 * name, the account, the sum, the transfer's or the receipt's own number.
 *
 * Only read: nothing here writes, so the bot that takes the receipts goes on
 * exactly as before.
 */

export interface ArchivedReceipt {
  /** The receipt's own id, as its transfer lists it. */
  id: string;
  kind: 'deal' | 'request' | 'tiktok';
  refId: string;
  at: string;
  url: string;
  fromGroup: boolean;
  transfer: {
    reference: string | null;
    name: string | null;
    account: string | null;
    amount: string;
    currency: string;
    bank: string | null;
  };
  /** What the receipt itself was read to say, when it was. */
  read: { amount: string | null; account: string | null; reference: string | null };
}

const SCAN = 1500;

/** Arabic written one way, lower case, for matching what was typed. */
function plain(text: string | null | undefined): string {
  return (text ?? '')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .toLowerCase()
    .trim();
}
const digitsOf = (text: string | null | undefined) => plain(text).replace(/\D/g, '');
const figure = (scaled: bigint | string | null | undefined) => {
  if (scaled === null || scaled === undefined) return '';
  const value = Number(BigInt(scaled)) / 1e8;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
};

/** Whether a receipt answers what was typed: a name or bank in words, an account, sum or number in digits. */
function matches(item: ArchivedReceipt, query: string): boolean {
  const words = plain(query);
  if (!words) return true;
  const digits = digitsOf(query);
  const onlyDigits = digits.length > 0 && /^[\d\s.,\-+]+$/.test(words);
  if (onlyDigits) {
    const sum = Number(words.replace(/[^\d.]/g, ''));
    const sums = [item.transfer.amount, item.read.amount].map((value) => Number(value ?? NaN));
    if (Number.isFinite(sum) && sums.some((value) => Math.abs(value - sum) < 0.005)) return true;
    // An account, a phone or a number: by its digits, three at least.
    if (digits.length >= 3) {
      return [item.transfer.account, item.read.account, item.transfer.reference, item.read.reference].some((value) =>
        digitsOf(value).includes(digits),
      );
    }
    return false;
  }
  const haystack = plain(
    [item.transfer.name, item.transfer.bank, item.transfer.account, item.transfer.reference, item.read.reference, item.read.account].join(' '),
  );
  return words.split(/\s+/).every((word) => haystack.includes(word));
}

export async function receiptsArchive(input: { from: Date; to: Date; q?: string | null; limit?: number }) {
  const range = { gte: input.from, lte: input.to };
  const limit = Math.min(Math.max(input.limit ?? 60, 1), 200);

  const [proofs, receipts, olderRequests, olderTiktoks] = await Promise.all([
    // A deal's receipts — without their bytes: the photo is fetched by the card.
    prisma.transactionProof.findMany({
      where: { kind: 'TRANSFER', createdAt: range },
      orderBy: { createdAt: 'desc' },
      take: SCAN,
      select: { id: true, transactionId: true, createdAt: true, sourceKey: true },
    }),
    prisma.transferReceipt.findMany({
      where: { createdAt: range },
      orderBy: { createdAt: 'desc' },
      take: SCAN,
      select: { id: true, kind: true, refId: true, imageId: true, sourceKey: true, createdAt: true },
    }),
    // A receipt kept on the row itself, from before a transfer could have several.
    prisma.bankRequest.findMany({
      where: { receiptId: { not: null }, sentAt: range },
      take: SCAN,
      select: { id: true, receiptId: true, sentAt: true },
    }),
    prisma.tiktokWithdrawal.findMany({
      where: { receiptId: { not: null }, sentAt: range, deletedAt: null },
      take: SCAN,
      select: { id: true, receiptId: true, sentAt: true },
    }),
  ]);

  const keptImages = new Set(receipts.map((row) => row.imageId));
  const rows: { id: string; kind: ArchivedReceipt['kind']; refId: string; at: Date; url: string; fromGroup: boolean }[] = [
    ...proofs.map((row) => ({
      id: row.id,
      kind: 'deal' as const,
      refId: row.transactionId,
      at: row.createdAt,
      url: `/api/bank/${row.transactionId}/proofs/${row.id}`,
      fromGroup: Boolean(row.sourceKey),
    })),
    ...receipts
      .filter((row) => row.kind === 'request' || row.kind === 'tiktok')
      .map((row) => ({
        id: row.id,
        kind: row.kind as 'request' | 'tiktok',
        refId: row.refId,
        at: row.createdAt,
        url: `/api/bank/groups/media/${row.imageId}`,
        fromGroup: Boolean(row.sourceKey),
      })),
    ...olderRequests
      .filter((row) => row.receiptId && !keptImages.has(row.receiptId))
      .map((row) => ({
        id: `own:${row.receiptId}`,
        kind: 'request' as const,
        refId: row.id,
        at: row.sentAt!,
        url: `/api/bank/groups/media/${row.receiptId}`,
        fromGroup: false,
      })),
    ...olderTiktoks
      .filter((row) => row.receiptId && !keptImages.has(row.receiptId))
      .map((row) => ({
        id: `own:${row.receiptId}`,
        kind: 'tiktok' as const,
        refId: row.id,
        at: row.sentAt!,
        url: `/api/bank/groups/media/${row.receiptId}`,
        fromGroup: false,
      })),
  ];

  const idsOf = (kind: ArchivedReceipt['kind']) => [...new Set(rows.filter((row) => row.kind === kind).map((row) => row.refId))];
  const receiptIds = rows.map((row) => row.id);
  const [deals, requests, tiktoks, payments, prints] = await Promise.all([
    prisma.transaction.findMany({
      where: { id: { in: idsOf('deal') } },
      select: {
        id: true,
        reference: true,
        recipientName: true,
        counterpartyName: true,
        customer: { select: { fullNameAr: true } },
        payoutAccount: true,
        payoutBankAmount: true,
        toCurrency: true,
        payoutBankChannel: true,
      },
    }),
    prisma.bankRequest.findMany({
      where: { id: { in: idsOf('request') } },
      select: { id: true, name: true, account: true, amount: true, currency: true, channel: true },
    }),
    prisma.tiktokWithdrawal.findMany({
      where: { id: { in: idsOf('tiktok') } },
      select: { id: true, beneficiaryName: true, account: true, payoutAmount: true, cashAmount: true, channel: true },
    }),
    prisma.transferPayment.findMany({
      where: { receiptId: { in: receiptIds } },
      select: { receiptId: true, amount: true, account: true },
    }),
    prisma.receiptFingerprint.findMany({
      where: { receiptId: { in: receiptIds }, reference: { not: null } },
      select: { receiptId: true, reference: true },
    }),
  ]);

  const items: ArchivedReceipt[] = [];
  for (const row of rows) {
    let transfer: ArchivedReceipt['transfer'] | null = null;
    if (row.kind === 'deal') {
      const deal = deals.find((entry) => entry.id === row.refId);
      if (deal) {
        transfer = {
          reference: deal.reference,
          name: deal.recipientName?.trim() || deal.customer?.fullNameAr || deal.counterpartyName?.trim() || null,
          account: deal.payoutAccount,
          amount: figure(deal.payoutBankAmount),
          currency: deal.toCurrency,
          bank: deal.payoutBankChannel,
        };
      }
    } else if (row.kind === 'request') {
      const request = requests.find((entry) => entry.id === row.refId);
      if (request) {
        transfer = {
          reference: null,
          name: request.name,
          account: request.account,
          amount: figure(request.amount),
          currency: request.currency,
          bank: request.channel,
        };
      }
    } else {
      const tiktok = tiktoks.find((entry) => entry.id === row.refId);
      if (tiktok) {
        transfer = {
          reference: null,
          name: tiktok.beneficiaryName,
          account: tiktok.account,
          amount: figure(tiktok.payoutAmount - tiktok.cashAmount),
          currency: 'ILS',
          bank: tiktok.channel,
        };
      }
    }
    if (!transfer) continue;
    const payment = payments.find((entry) => entry.receiptId === row.id);
    items.push({
      id: row.id,
      kind: row.kind,
      refId: row.refId,
      at: row.at.toISOString(),
      url: row.url,
      fromGroup: row.fromGroup,
      transfer,
      read: {
        amount: payment?.amount ? figure(payment.amount) : null,
        account: payment?.account ?? null,
        reference: prints.find((entry) => entry.receiptId === row.id)?.reference ?? null,
      },
    });
  }

  const found = items.filter((item) => matches(item, input.q ?? '')).sort((a, b) => b.at.localeCompare(a.at));
  return { total: found.length, items: found.slice(0, limit) };
}
