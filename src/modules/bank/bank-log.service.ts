import 'server-only';
import { containsInsensitive, type ContainsFilter } from '@/core/db/search';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { ACCOUNT_DIGITS, logRowFits, numberKey, readLogQuery, steadyPart, typedSum, type LogQuery, type LogRow } from '@/lib/bank-log-search';
import { TRANSACTION_TYPES } from '@/modules/exchange/transaction-types';
import * as settings from '@/modules/settings/settings.service';
import { copyGroupFor, groupFor, parseRoutes } from '@/modules/whatsapp/group-routes';
import type { ReceiptKind } from './bank-receipts.service';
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

/** Read closely at most, the newest first, of what the database narrowed the search to. */
const CANDIDATES = 20_000;

type Field = (filter: ContainsFilter) => Record<string, unknown>;

/**
 * What the database can narrow a search to, never leaving out a row that
 * answers it: a word by its steady part, a number by its digits, its sum, or an
 * account written with spaces. Each row is then read closely.
 */
function narrowed(
  query: LogQuery,
  names: Field[],
  accounts: Field[],
  sums: (sum: bigint) => Record<string, unknown>[],
  /** The transfers whose receipts hold what was typed. */
  byReceipt: (text: string) => string[],
) {
  const receipted = (text: string) => {
    const ids = byReceipt(text);
    return ids.length ? [{ id: { in: ids } }] : [];
  };
  const spaced = accounts.flatMap((field) => [field({ contains: ' ' }), field({ contains: '-' })]);
  const and: Record<string, unknown>[] = [];
  for (const word of query.words) {
    const part = steadyPart(word);
    if (!part) continue;
    and.push({
      OR: [
        ...[...names, ...accounts].map((field) => field(containsInsensitive(part))),
        ...(/\d/.test(word) ? spaced : []),
        ...receipted(word),
      ],
    });
  }
  const oneOf = (text: string) => {
    const digits = numberKey(text);
    // Without its first noughts: 0599 is kept as 970599 too.
    const inside = digits.replace(/^0+/, '');
    const sum = typedSum(text);
    return [
      ...(digits ? [...names, ...accounts].map((field) => field({ contains: inside })) : []),
      ...(digits.length >= ACCOUNT_DIGITS ? spaced : []),
      ...(sum !== null ? sums(sum) : []),
      ...receipted(text),
    ];
  };
  for (const run of query.numbers) {
    const or = [...oneOf(run.join('')), ...(run.length > 1 ? oneOf(run[0]!) : [])];
    if (or.length) and.push({ OR: or });
  }
  return and;
}

/** As many of the receipts that hold one word or number are looked at, the newest first. */
const RECEIPTS = 2_000;

interface OnReceipt {
  codes: string[];
  accounts: string[];
  names: string[];
}

/**
 * What was typed, looked for on the receipts themselves: the bank's own number
 * for the transfer, the account and the name it printed. They were read when
 * the receipt came in; nothing is read again here.
 */
async function onReceipts(query: LogQuery) {
  const seen = new Map<string, OnReceipt>();
  const byText = new Map<string, Map<string, Set<string>>>();
  const hit = (text: string, row: { kind: string; refId: string }, add: Partial<Record<keyof OnReceipt, string | null>>) => {
    const key = `${row.kind}:${row.refId}`;
    const held = seen.get(key) ?? { codes: [], accounts: [], names: [] };
    for (const part of ['codes', 'accounts', 'names'] as const) if (add[part]) held[part].push(add[part]);
    seen.set(key, held);
    const kinds = byText.get(text) ?? new Map<string, Set<string>>();
    kinds.set(row.kind, (kinds.get(row.kind) ?? new Set<string>()).add(row.refId));
    byText.set(text, kinds);
  };
  const newest = { orderBy: { createdAt: 'desc' as const }, take: RECEIPTS };
  const codes = async (text: string, inside: string) => {
    const rows = await prisma.receiptFingerprint.findMany({
      where: { reference: { contains: inside } },
      ...newest,
      select: { kind: true, refId: true, reference: true },
    });
    for (const row of rows) hit(text, row, { codes: row.reference });
  };
  const payments = async (text: string, where: object) => {
    const rows = await prisma.transferPayment.findMany({
      where,
      ...newest,
      select: { kind: true, refId: true, account: true, name: true },
    });
    for (const row of rows) hit(text, row, { accounts: row.account, names: row.name });
  };

  const numbers = new Set(query.numbers.flatMap((run) => [run.join(''), ...run]));
  await Promise.all([
    ...[...numbers].flatMap((text) => {
      const digits = numberKey(text);
      if (digits.length < ACCOUNT_DIGITS || /\d[.,]\d/.test(text)) return [];
      const inside = digits.replace(/^0+/, '');
      return inside ? [codes(text, inside), payments(text, { account: { contains: inside } })] : [];
    }),
    ...query.words.flatMap((word) => {
      const part = steadyPart(word);
      const code = word.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();
      return [
        ...(part ? [payments(word, { name: containsInsensitive(part) })] : []),
        // A number with letters in it, as some banks write theirs: «FT25350XK».
        ...(/\d/.test(code) && code.length >= ACCOUNT_DIGITS ? [codes(word, code)] : []),
      ];
    }),
  ]);
  return {
    ids: (kind: ReceiptKind) => (text: string) => [...(byText.get(text)?.get(kind) ?? [])],
    of: (kind: ReceiptKind, id: string): OnReceipt => seen.get(`${kind}:${id}`) ?? { codes: [], accounts: [], names: [] },
  };
}

/** The transfers that answer a search, by the same rules whichever of the three they are. */
async function found(query: LogQuery, where: Awaited<ReturnType<typeof scope>>, sentWhen: object) {
  const receipts = await onReceipts(query);
  const [deals, requests, tiktoks] = await Promise.all([
    prisma.transaction.findMany({
      where: {
        ...SENT_DEAL,
        transferConfirmedAt: sentWhen,
        AND: [
          where.deal,
          ...narrowed(
            query,
            [
              (filter) => ({ reference: filter }),
              (filter) => ({ payoutBankChannel: filter }),
              (filter) => ({ recipientName: filter }),
              (filter) => ({ counterpartyName: filter }),
              (filter) => ({ customer: { fullNameAr: filter } }),
            ],
            [
              (filter) => ({ payoutAccount: filter }),
              (filter) => ({ recipientPhone: filter }),
              (filter) => ({ counterpartyPhone: filter }),
              (filter) => ({ customer: { phone: filter } }),
            ],
            (sum) => [{ payoutBankAmount: sum }],
            receipts.ids('deal'),
          ),
        ],
      },
      orderBy: { transferConfirmedAt: 'desc' },
      take: CANDIDATES,
      select: {
        id: true,
        reference: true,
        payoutAccount: true,
        payoutBankChannel: true,
        payoutBankAmount: true,
        toCurrency: true,
        recipientName: true,
        recipientPhone: true,
        counterpartyName: true,
        counterpartyPhone: true,
        customer: { select: { fullNameAr: true, phone: true } },
      },
    }),
    prisma.bankRequest.findMany({
      where: {
        ...where.request,
        status: 'SENT',
        sentAt: sentWhen,
        AND: narrowed(
          query,
          [(filter) => ({ name: filter }), (filter) => ({ channel: filter })],
          [(filter) => ({ account: filter })],
          (sum) => [{ amount: sum }],
          receipts.ids('request'),
        ),
      },
      orderBy: { sentAt: 'desc' },
      take: CANDIDATES,
      select: { id: true, name: true, channel: true, account: true, amount: true, currency: true },
    }),
    prisma.tiktokWithdrawal.findMany({
      where: {
        ...where.tiktok,
        deletedAt: null,
        sentAt: sentWhen,
        AND: narrowed(
          query,
          [(filter) => ({ beneficiaryName: filter }), (filter) => ({ channel: filter })],
          [(filter) => ({ account: filter })],
          // Part of it paid in notes: the sum shown is what is left of it.
          (sum) => [{ payoutAmount: sum }, { cashAmount: { gt: 0n } }],
          receipts.ids('tiktok'),
        ),
      },
      orderBy: { sentAt: 'desc' },
      take: CANDIDATES,
      select: { id: true, beneficiaryName: true, channel: true, account: true, payoutAmount: true, cashAmount: true },
    }),
  ]);
  /** A transfer's own names and accounts, and those on its receipts. */
  const withReceipt = (kind: ReceiptKind, id: string, names: LogRow['names'], accounts: LogRow['accounts']) => {
    const on = receipts.of(kind, id);
    return { names: [...names, ...on.names], accounts: [...accounts, ...on.accounts], codes: on.codes };
  };
  const first = (ids: string[]) => ({ id: { in: ids.slice(0, LIMIT + 1) } });
  return {
    deal: first(
      deals
        .filter((row) =>
          logRowFits(
            {
              ...withReceipt(
                'deal',
                row.id,
                [row.recipientName, row.customer?.fullNameAr, row.counterpartyName, row.payoutBankChannel],
                [row.payoutAccount, row.recipientPhone, row.counterpartyPhone, row.customer?.phone],
              ),
              reference: row.reference,
              amount: row.payoutBankAmount,
              currency: row.toCurrency,
            },
            query,
          ),
        )
        .map((row) => row.id),
    ),
    request: first(
      requests
        .filter((row) =>
          logRowFits(
            {
              ...withReceipt('request', row.id, [row.name, row.channel], [row.account]),
              reference: null,
              amount: row.amount,
              currency: row.currency,
            },
            query,
          ),
        )
        .map((row) => row.id),
    ),
    tiktok: first(
      tiktoks
        .filter((row) =>
          logRowFits(
            {
              ...withReceipt('tiktok', row.id, [row.beneficiaryName, row.channel], [row.account]),
              reference: null,
              amount: row.payoutAmount - row.cashAmount,
              currency: 'ILS',
            },
            query,
          ),
        )
        .map((row) => row.id),
    ),
  };
}

/** A deal's transfer that went, and stands. */
const SENT_DEAL = {
  payoutBankAmount: { gt: 0n },
  reversalOfId: null,
  status: { notIn: ['REVERSED', 'PENDING_TRANSFER'] },
};

/** The transfers of these days; or the ones a search finds in them, or in every day when none are given. */
export async function bankLog(input: { days: { from: Date; to: Date } | null; q?: string | null; take?: number }) {
  const limit = input.take ?? LIMIT;
  const where = await scope();
  const sentWhen = input.days ? { gte: input.days.from, lt: input.days.to } : { not: null };
  const hits = input.q?.trim() ? await found(readLogQuery(input.q), where, sentWhen) : null;

  const [deals, requests, tiktoks] = await Promise.all([
    prisma.transaction.findMany({
      where: { ...SENT_DEAL, transferConfirmedAt: sentWhen, AND: [where.deal, hits?.deal ?? {}] },
      orderBy: { transferConfirmedAt: 'desc' },
      take: limit + 1,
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
      where: { ...where.request, status: 'SENT', sentAt: sentWhen, ...hits?.request },
      orderBy: { sentAt: 'desc' },
      take: limit + 1,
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
      where: { ...where.tiktok, deletedAt: null, sentAt: sentWhen, ...hits?.tiktok },
      orderBy: { sentAt: 'desc' },
      take: limit + 1,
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

  const shown = all.slice(0, limit);
  const others = shown.filter((row) => row.kind !== 'deal');
  const [receipts, codes, paid] = await Promise.all([
    others.length
      ? prisma.transferReceipt.findMany({
          where: { refId: { in: others.map((row) => row.id) } },
          orderBy: { createdAt: 'asc' },
          select: { kind: true, refId: true, imageId: true },
        })
      : Promise.resolve([]),
    // The bank's own number for each, as read off its receipt when it came in.
    shown.length
      ? prisma.receiptFingerprint.findMany({
          where: { refId: { in: shown.map((row) => row.id) }, reference: { not: null } },
          orderBy: { createdAt: 'asc' },
          select: { kind: true, refId: true, reference: true },
        })
      : Promise.resolve([]),
    paidSoFar(shown.map((row) => ({ kind: row.kind, id: row.id, currency: row.currency }))),
  ]);
  return {
    more: all.length > limit,
    items: shown.map(({ files, at, amount, ...row }) => {
      const sum = paid.get(`${row.kind}:${row.id}`) ?? 0n;
      // Closed with less sent than asked, as its receipts read: said so, or the customer is told wrong.
      const left = sum > 0n ? leftOf(amount, sum) : 0n;
      return {
        ...row,
        at: at.toISOString(),
        amount: amount.toString(),
        sent: left > 0n ? sum.toString() : null,
        codes: [
          ...new Set(codes.filter((entry) => entry.kind === row.kind && entry.refId === row.id).map((entry) => entry.reference!)),
        ],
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
