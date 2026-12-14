import 'server-only';
import { containsInsensitive } from '@/core/db/search';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { TRANSACTION_TYPES } from '@/modules/exchange/transaction-types';
import * as settings from '@/modules/settings/settings.service';
import { copyGroupFor, groupFor, parseRoutes } from '@/modules/whatsapp/group-routes';
import type { ReceiptKind } from './bank-receipts.service';
import { typedSum } from './bank.service';
import { DEAL_ACCOUNT_SELECT, dealAccount } from './deal-account';
import { bankGroup } from './group-feed.service';
import { leftOf, paidSoFar } from './transfer-payments.service';

/**
 * سجل البنك — the transfers the bank desk carried out, by when they were sent,
 * for the inquiries desk to answer "did my transfer go?".
 *
 * Only read, and only what was sent: to whom, where, how much, when and by
 * whom, and its receipt. Nothing of the deal behind it — what came in, at what
 * price — nor any balance.
 */

/** Newest first, up to this many; the rest is found by searching or by narrower days. */
const LIMIT = 300;

/** The desk's own transfers: those of the bank group, as the desk lists them. */
async function scope() {
  const bank = await bankGroup();
  if (!bank) return { deal: {}, request: {}, tiktok: { bankChat: { not: null } } };
  const [routes, mainGroup] = await Promise.all([
    settings.getString('whatsapp.groupRoutes').then(parseRoutes),
    settings.getString('whatsapp.groupId').then((id) => id.trim()),
  ]);
  const routedHere = TRANSACTION_TYPES.filter(
    (type) => copyGroupFor(type, routes, mainGroup) === bank.id || groupFor(type, routes, mainGroup) === bank.id,
  );
  return {
    deal: {
      OR: [
        { copyChat: bank.id },
        { announcedChat: bank.id },
        // Sent though its message never reached the group.
        { type: { in: routedHere }, unannounced: false, copyMessageId: null, announcedMessageId: null },
      ],
    },
    request: { chat: bank.id },
    tiktok: { bankChat: bank.id },
  };
}

/** What was typed, as it is looked for: words, a number's digits however it was written, a sum. */
function typed(search: string) {
  const term = search.trim();
  const digits = /^[\d\s+-]+$/.test(term) ? term.replace(/\D/g, '') : '';
  // 0591234567 and 970591234567 are one number: its last nine digits find both.
  const phone = /^(0|00970|970|00972|972)5\d{8}$/.test(digits);
  const words = containsInsensitive(phone ? digits.slice(-9) : digits || term);
  return { words, sum: typedSum(term) };
}

export async function bankLog(input: { from: Date; to: Date; q?: string | null }) {
  const where = await scope();
  const search = input.q?.trim() ? typed(input.q) : null;
  // Looked for in every day; otherwise the days asked for, by when it was sent.
  const sentWhen = search ? { not: null } : { gte: input.from, lt: input.to };

  const [deals, requests, tiktoks] = await Promise.all([
    prisma.transaction.findMany({
      where: {
        transferConfirmedAt: sentWhen,
        payoutBankAmount: { gt: 0n },
        reversalOfId: null,
        status: { notIn: ['REVERSED', 'PENDING_TRANSFER'] },
        AND: [
          where.deal,
          ...(search
            ? [
                {
                  OR: [
                    { reference: search.words },
                    { payoutAccount: search.words },
                    { payoutBankChannel: search.words },
                    { recipientName: search.words },
                    { recipientPhone: search.words },
                    { counterpartyName: search.words },
                    { counterpartyPhone: search.words },
                    { customer: { fullNameAr: search.words } },
                    { customer: { phone: search.words } },
                    ...(search.sum !== null ? [{ payoutBankAmount: search.sum }] : []),
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: { transferConfirmedAt: 'desc' },
      take: LIMIT + 1,
      select: {
        ...DEAL_ACCOUNT_SELECT,
        id: true,
        reference: true,
        toCurrency: true,
        payoutBankAmount: true,
        payoutBankChannel: true,
        recipientName: true,
        counterpartyName: true,
        transferConfirmedAt: true,
        customer: { select: { fullNameAr: true, phone: true } },
        transferConfirmedBy: { select: { fullNameAr: true } },
        proofs: { where: { kind: 'TRANSFER' }, orderBy: { createdAt: 'asc' }, select: { id: true } },
      },
    }),
    prisma.bankRequest.findMany({
      where: {
        ...where.request,
        status: 'SENT',
        sentAt: sentWhen,
        ...(search
          ? {
              OR: [
                { account: search.words },
                { name: search.words },
                { channel: search.words },
                ...(search.sum !== null ? [{ amount: search.sum }] : []),
              ],
            }
          : {}),
      },
      orderBy: { sentAt: 'desc' },
      take: LIMIT + 1,
      select: {
        id: true,
        name: true,
        account: true,
        channel: true,
        amount: true,
        currency: true,
        sentAt: true,
        sentByName: true,
        receiptId: true,
      },
    }),
    prisma.tiktokWithdrawal.findMany({
      where: {
        ...where.tiktok,
        deletedAt: null,
        sentAt: sentWhen,
        ...(search
          ? {
              OR: [
                { account: search.words },
                { beneficiaryName: search.words },
                { channel: search.words },
                ...(search.sum !== null ? [{ payoutAmount: search.sum }] : []),
              ],
            }
          : {}),
      },
      orderBy: { sentAt: 'desc' },
      take: LIMIT + 1,
      select: {
        id: true,
        beneficiaryName: true,
        account: true,
        channel: true,
        payoutAmount: true,
        cashAmount: true,
        sentAt: true,
        sentByName: true,
        receiptId: true,
      },
    }),
  ]);

  const all = [
    ...deals.map((row) => ({
      kind: 'deal' as ReceiptKind,
      id: row.id,
      reference: row.reference as string | null,
      // Received, it is the recipient's; otherwise the customer's, as the desk names it.
      name:
        (row.type === 'REMITTANCE_IN' || row.type === 'PAYPAL_IN' ? row.recipientName : null) ??
        row.customer?.fullNameAr ??
        row.counterpartyName ??
        row.recipientName,
      account: dealAccount(row),
      bank: row.payoutBankChannel,
      amount: row.payoutBankAmount,
      currency: row.toCurrency,
      at: row.transferConfirmedAt!,
      by: row.transferConfirmedBy?.fullNameAr ?? null,
      files: row.proofs.map((proof) => proof.id),
    })),
    ...requests.map((row) => ({
      kind: 'request' as ReceiptKind,
      id: row.id,
      reference: null as string | null,
      name: row.name,
      account: row.account as string | null,
      bank: row.channel,
      amount: row.amount,
      currency: row.currency,
      at: row.sentAt!,
      by: row.sentByName,
      files: row.receiptId ? [row.receiptId] : [],
    })),
    ...tiktoks
      .filter((row) => row.payoutAmount > row.cashAmount)
      .map((row) => ({
        kind: 'tiktok' as ReceiptKind,
        id: row.id,
        reference: null as string | null,
        name: row.beneficiaryName,
        account: row.account || null,
        bank: row.channel || null,
        amount: row.payoutAmount - row.cashAmount,
        currency: 'ILS',
        at: row.sentAt!,
        by: row.sentByName,
        files: row.receiptId ? [row.receiptId] : [],
      })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  const shown = all.slice(0, LIMIT);
  const others = shown.filter((row) => row.kind !== 'deal');
  const [receipts, paid] = await Promise.all([
    others.length
      ? prisma.transferReceipt.findMany({
          where: { refId: { in: others.map((row) => row.id) } },
          orderBy: { createdAt: 'asc' },
          select: { kind: true, refId: true, imageId: true },
        })
      : Promise.resolve([]),
    paidSoFar(shown.map((row) => ({ kind: row.kind, id: row.id, currency: row.currency }))),
  ]);
  return {
    more: all.length > LIMIT,
    items: shown.map(({ files, at, amount, ...row }) => {
      const sum = paid.get(`${row.kind}:${row.id}`) ?? 0n;
      // Closed with less sent than asked, as its receipts read: said so, or the customer is told wrong.
      const left = sum > 0n ? leftOf(amount, sum) : 0n;
      return {
        ...row,
        at: at.toISOString(),
        amount: amount.toString(),
        sent: left > 0n ? sum.toString() : null,
        receipts: [
          ...new Set([
            ...files,
            ...receipts
              .filter((entry) => entry.kind === row.kind && entry.refId === row.id)
              .map((entry) => entry.imageId),
          ]),
        ],
      };
    }),
  };
}

/** One receipt's photo, of a transfer in the log and no other. */
export async function bankLogReceipt(kind: ReceiptKind, id: string, file: string) {
  const where = await scope();
  const missing = () => errors.notFound('Receipt', file);
  if (kind === 'deal') {
    const proof = await prisma.transactionProof.findFirst({
      where: {
        id: file,
        kind: 'TRANSFER',
        transaction: {
          id,
          transferConfirmedAt: { not: null },
          reversalOfId: null,
          status: { notIn: ['REVERSED', 'PENDING_TRANSFER'] },
          AND: [where.deal],
        },
      },
      select: { data: true, mimeType: true },
    });
    if (!proof) throw missing();
    return proof;
  }
  const row =
    kind === 'request'
      ? await prisma.bankRequest.findFirst({
          where: { id, status: 'SENT', ...where.request },
          select: { receiptId: true },
        })
      : await prisma.tiktokWithdrawal.findFirst({
          where: { id, deletedAt: null, sentAt: { not: null }, ...where.tiktok },
          select: { receiptId: true },
        });
  if (!row) throw missing();
  if (row.receiptId !== file) {
    const kept = await prisma.transferReceipt.findFirst({
      where: { kind, refId: id, imageId: file },
      select: { id: true },
    });
    if (!kept) throw missing();
  }
  const image = await prisma.chatImage.findUnique({ where: { id: file }, select: { data: true, mimeType: true } });
  if (!image) throw missing();
  return image;
}
