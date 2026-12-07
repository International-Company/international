import 'server-only';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { wordsIn } from '@/core/db/search';
import { listActiveRates } from '@/modules/exchange/rates.service';

/**
 * The inquiries desk: what a customer at the window or on the phone asks, and
 * nothing more.
 *
 * Was it recorded? Has the transfer gone, and when? Did the agent confirm the
 * notice? Each answered as a state, never an amount: the desk handles no money
 * and is not shown any. Accounts are shown by their last four digits, enough
 * to say "the one ending 1234" and no more.
 */

export type DealState = 'DONE' | 'WAITING' | 'SENT' | 'CANCELLED' | 'CORRECTED';

export interface InquiryDeal {
  kind: 'deal' | 'tiktok';
  id: string;
  reference: string | null;
  type: string;
  state: DealState;
  name: string | null;
  account: string | null;
  channel: string | null;
  createdAt: Date;
  sentAt: Date | null;
  sentBy: string | null;
}

export interface InquiryNotice {
  id: string;
  direction: string;
  network: string;
  status: string;
  customerName: string | null;
  beneficiaryName: string | null;
  destination: string | null;
  country: string | null;
  paid: boolean;
  toldAt: Date | null;
  createdAt: Date;
  decidedAt: Date | null;
}

/** The last four digits, the rest hidden: enough to recognise, not to copy. */
export function tail(account: string | null | undefined): string | null {
  const text = account?.replace(/\s+/g, '').trim();
  if (!text) return null;
  return text.length <= 4 ? text : `••••${text.slice(-4)}`;
}

function digitsOf(typed: string): string {
  return /^[\d\s+\-٠-٩]+$/.test(typed)
    ? typed.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, '')
    : '';
}

function dealState(row: { status: string; transferConfirmedAt: Date | null; correctedToId: string | null }): DealState {
  if (row.status === 'REVERSED') return row.correctedToId ? 'CORRECTED' : 'CANCELLED';
  if (row.transferConfirmedAt) return 'SENT';
  if (row.status === 'PENDING_TRANSFER') return 'WAITING';
  return 'DONE';
}

const dealSelect = {
  id: true,
  reference: true,
  type: true,
  status: true,
  transferConfirmedAt: true,
  transferConfirmedBy: { select: { fullNameAr: true } },
  correctedToId: true,
  recipientName: true,
  counterpartyName: true,
  payoutAccount: true,
  payoutBankChannel: true,
  createdAt: true,
  customer: { select: { fullNameAr: true, fullNameEn: true } },
} satisfies Prisma.TransactionSelect;

function dealOf(row: Prisma.TransactionGetPayload<{ select: typeof dealSelect }>): InquiryDeal {
  return {
    kind: 'deal',
    id: row.id,
    reference: row.reference,
    type: row.type,
    state: dealState(row),
    name: row.recipientName?.trim() || row.customer?.fullNameAr?.trim() || row.customer?.fullNameEn?.trim() || row.counterpartyName?.trim() || null,
    account: tail(row.payoutAccount),
    channel: row.payoutBankChannel,
    createdAt: row.createdAt,
    sentAt: row.transferConfirmedAt,
    sentBy: row.transferConfirmedBy?.fullNameAr ?? null,
  };
}

const tiktokSelect = {
  id: true,
  beneficiaryName: true,
  account: true,
  channel: true,
  payoutAmount: true,
  cashAmount: true,
  createdAt: true,
  deletedAt: true,
  sentAt: true,
  sentByName: true,
} satisfies Prisma.TiktokWithdrawalSelect;

function tiktokOf(row: Prisma.TiktokWithdrawalGetPayload<{ select: typeof tiktokSelect }>): InquiryDeal {
  const transfer = row.payoutAmount - row.cashAmount > 0n;
  return {
    kind: 'tiktok',
    id: row.id,
    reference: null,
    type: 'TIKTOK',
    state: row.deletedAt ? 'CANCELLED' : row.sentAt ? 'SENT' : transfer ? 'WAITING' : 'DONE',
    name: row.beneficiaryName.trim() || null,
    account: tail(row.account),
    channel: row.channel || null,
    createdAt: row.createdAt,
    sentAt: row.sentAt,
    sentBy: row.sentByName,
  };
}

export async function search(term: string) {
  const typed = term.trim().slice(0, 80);
  if (typed.length < 2) return { customers: [], deals: [], notices: [] };
  const digits = digitsOf(typed);
  const words = digits || typed;

  const [customers, deals, tiktoks, notices] = await Promise.all([
    prisma.customer.findMany({
      where: wordsIn<Prisma.CustomerWhereInput>(words, [
        (match) => ({ code: match }),
        (match) => ({ fullNameAr: match }),
        (match) => ({ fullNameEn: match }),
        (match) => ({ phone: match }),
        (match) => ({ altPhone: match }),
        (match) => ({ nationalId: match }),
      ]),
      take: 6,
      orderBy: { createdAt: 'desc' },
      select: { id: true, code: true, fullNameAr: true, fullNameEn: true, phone: true },
    }),
    prisma.transaction.findMany({
      where: {
        reversalOfId: null,
        ...wordsIn<Prisma.TransactionWhereInput>(words, [
          (match) => ({ reference: match }),
          (match) => ({ counterpartyName: match }),
          (match) => ({ counterpartyPhone: match }),
          (match) => ({ recipientName: match }),
          (match) => ({ recipientPhone: match }),
          (match) => ({ payoutAccount: match }),
          (match) => ({ customer: { fullNameAr: match } }),
          (match) => ({ customer: { fullNameEn: match } }),
          (match) => ({ customer: { code: match } }),
          (match) => ({ customer: { phone: match } }),
        ]),
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: dealSelect,
    }),
    prisma.tiktokWithdrawal.findMany({
      where: wordsIn<Prisma.TiktokWithdrawalWhereInput>(words, [
        (match) => ({ beneficiaryName: match }),
        (match) => ({ account: match }),
      ]),
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: tiktokSelect,
    }),
    prisma.remittanceNotice.findMany({
      where: wordsIn<Prisma.RemittanceNoticeWhereInput>(words, [
        (match) => ({ customerName: match }),
        (match) => ({ customerPhone: match }),
        (match) => ({ beneficiaryName: match }),
        (match) => ({ beneficiaryPhone: match }),
        (match) => ({ beneficiaryAccount: match }),
      ]),
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
  ]);

  return {
    customers: customers.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.fullNameAr?.trim() || row.fullNameEn,
      phone: row.phone,
    })),
    deals: [...deals.map(dealOf), ...tiktoks.map(tiktokOf)]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 25),
    notices: notices.map(noticeOf),
  };
}

function noticeOf(row: {
  id: string;
  direction: string;
  network: string;
  status: string;
  customerName: string | null;
  beneficiaryName: string | null;
  destination: string | null;
  country: string | null;
  transactionId: string | null;
  customerToldAt: Date | null;
  createdAt: Date;
  decidedAt: Date | null;
}): InquiryNotice {
  return {
    id: row.id,
    direction: row.direction,
    network: row.network,
    status: row.status,
    customerName: row.customerName,
    beneficiaryName: row.beneficiaryName,
    destination: row.destination,
    country: row.country,
    paid: Boolean(row.transactionId),
    toldAt: row.customerToldAt,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
  };
}

/** A customer's file: who they are, and how their dealings stand, without a sum. */
export async function customerCard(id: string) {
  const customer = await prisma.customer.findUnique({
    where: { id },
    select: {
      id: true,
      code: true,
      fullNameAr: true,
      fullNameEn: true,
      phone: true,
      altPhone: true,
      city: true,
      notes: true,
      isBlocked: true,
      createdAt: true,
    },
  });
  if (!customer) throw errors.notFound('Customer', id);
  const phone = customer.phone?.replace(/\D/g, '').slice(-9);
  const deals = await prisma.transaction.findMany({
    where: {
      reversalOfId: null,
      OR: [{ customerId: id }, ...(phone && phone.length >= 7 ? [{ counterpartyPhone: { endsWith: phone } }] : [])],
    },
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: dealSelect,
  });
  return { ...customer, deals: deals.map(dealOf) };
}

/** The office's prices at the till, as it would quote them: what it buys at and sells at. */
export async function prices() {
  const [rates, currencies] = await Promise.all([
    listActiveRates(),
    prisma.currency.findMany({ where: { isActive: true }, select: { code: true, nameAr: true, nameEn: true } }),
  ]);
  const names = new Map(currencies.map((currency) => [currency.code, currency]));
  return rates
    .filter((rate) => rate.channel === 'CASH')
    .map((rate) => ({
      baseCode: rate.baseCode,
      quoteCode: rate.quoteCode,
      baseName: names.get(rate.baseCode)?.nameAr ?? rate.baseCode,
      buyRate: rate.buyRate.toString(),
      sellRate: rate.sellRate.toString(),
      since: rate.effectiveFrom,
    }));
}
