import 'server-only';
import { prisma } from '@/core/db/prisma';
import { isRemittanceType } from '@/modules/exchange/transaction-types';
import { executorGroups, watched } from './group-feed.service';

/**
 * إشعارات بنك — every receipt the transfers carry, in one place, newest
 * first, found again when someone asks about one: by any name on it, the
 * account, the sum, a number, the day; and each one followed back along its
 * way — where the transfer came from, who recorded it and how, where it was
 * passed on, how its receipt arrived, and who sent it.
 *
 * Only read: nothing here writes, so the bot that takes the receipts goes on
 * exactly as before.
 */

export type ArchiveKind = 'deal' | 'request' | 'tiktok';
/** What a receipt is shown as: a deal at the counter, a remittance, a group's request, a TikTok withdrawal. */
export type ArchiveCategory = 'machine' | 'remittance' | 'request' | 'tiktok';

export interface ArchivedReceipt {
  /** The receipt's own id, as its transfer lists it. */
  id: string;
  kind: ArchiveKind;
  category: ArchiveCategory;
  refId: string;
  at: string;
  url: string;
  /** The small picture for the list. */
  thumb: string;
  fromGroup: boolean;
  transfer: {
    reference: string | null;
    name: string | null;
    account: string | null;
    amount: string;
    currency: string;
    bank: string | null;
  };
  /** Whether the transfer is marked sent. */
  sent: boolean;
  /** Where the transfer came from: a deal's type and teller, a request's group and sender, a TikTok's teller. */
  origin: { type: string | null; by: string | null; group: string | null };
  /** What the receipt itself was read to say, when it was. */
  read: { amount: string | null; account: string | null; reference: string | null };
}

const SCAN = 2500;

// ---------------------------------------------------------------------------
// Reading what was typed
// ---------------------------------------------------------------------------

/** Arabic written one way, lower case, digits as digits — for matching what was typed. */
export function plain(text: string | null | undefined): string {
  return (text ?? '')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .toLowerCase()
    .replace(/عبد\s+ال/g, 'عبدال')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A word without its article: «الخليلي» and «خليلي» are one name. */
const bare = (word: string) => (word.length > 3 && word.startsWith('ال') ? word.slice(2) : word);

/** Whether two words differ by one letter at most: a slip of the finger. */
function nearly(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let slips = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    slips += 1;
    if (slips > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }
  return slips + (a.length - i) + (b.length - j) <= 1;
}

const digitsOf = (text: string | null | undefined) => plain(text).replace(/\D/g, '');

/** A name typed matches when every word of it is found, whole or begun, in any order — a slip allowed in a long word. */
export function nameMatches(haystack: string, query: string): boolean {
  const words = plain(haystack).split(' ').filter(Boolean).map(bare);
  const joined = words.join(' ');
  return plain(query)
    .split(' ')
    .filter(Boolean)
    .map(bare)
    .every(
      (token) =>
        joined.includes(token) ||
        words.some((word) => word.startsWith(token)) ||
        (token.length >= 4 && words.some((word) => nearly(word, token))),
    );
}

const figure = (scaled: bigint | string | null | undefined) => {
  if (scaled === null || scaled === undefined) return '';
  const value = Number(BigInt(scaled)) / 1e8;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
};

/** Whether a receipt answers what was typed: names in words, an account, sum or number in digits. */
export function matches(item: ArchivedReceipt, query: string): boolean {
  const words = plain(query);
  if (!words) return true;
  const digits = digitsOf(query);
  const onlyDigits = digits.length > 0 && /^[\d\s.,\-+#]+$/.test(words);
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
  // A transfer's number typed with its letters: TXN-2026…
  if (item.transfer.reference && plain(item.transfer.reference).includes(words)) return true;
  return nameMatches(
    [item.transfer.name, item.origin.by, item.origin.group, item.transfer.bank, item.transfer.account, item.read.reference].join(' '),
    query,
  );
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

const nameOf = (user: { fullNameAr: string | null } | null | undefined) => user?.fullNameAr?.trim() || null;

async function groupNames(): Promise<Map<string, string>> {
  const [followed, executors] = await Promise.all([watched().catch(() => []), executorGroups().catch(() => [])]);
  return new Map([...followed, ...executors].map((group) => [group.id, group.name]));
}

export async function receiptsArchive(input: {
  from: Date;
  to: Date;
  q?: string | null;
  category?: ArchiveCategory | null;
  source?: 'group' | 'desk' | null;
  limit?: number;
}) {
  const range = { gte: input.from, lt: input.to };
  const limit = Math.min(Math.max(input.limit ?? 60, 1), 300);
  const asked = input.category ?? null;
  // A deal is the counter's or a remittance: both are read as deals, then told apart by their type.
  const want = (kind: ArchiveKind) =>
    !asked || (kind === 'deal' ? asked === 'machine' || asked === 'remittance' : asked === kind);

  const [proofs, receipts, olderRequests, olderTiktoks, groups] = await Promise.all([
    // A deal's receipts — without their bytes: the picture is fetched by the card.
    want('deal')
      ? prisma.transactionProof.findMany({
          where: { kind: 'TRANSFER', createdAt: range },
          orderBy: { createdAt: 'desc' },
          take: SCAN,
          select: { id: true, transactionId: true, createdAt: true, sourceKey: true },
        })
      : [],
    want('request') || want('tiktok')
      ? prisma.transferReceipt.findMany({
          where: { createdAt: range, kind: asked === 'request' || asked === 'tiktok' ? asked : { in: ['request', 'tiktok'] } },
          orderBy: { createdAt: 'desc' },
          take: SCAN,
          select: { id: true, kind: true, refId: true, imageId: true, sourceKey: true, createdAt: true },
        })
      : [],
    // A receipt kept on the row itself, from before a transfer could have several.
    want('request')
      ? prisma.bankRequest.findMany({
          where: { receiptId: { not: null }, sentAt: range },
          take: SCAN,
          select: { id: true, receiptId: true, sentAt: true },
        })
      : [],
    want('tiktok')
      ? prisma.tiktokWithdrawal.findMany({
          where: { receiptId: { not: null }, sentAt: range, deletedAt: null },
          take: SCAN,
          select: { id: true, receiptId: true, sentAt: true },
        })
      : [],
    groupNames(),
  ]);

  const keptImages = new Set(receipts.map((row) => row.imageId));
  type Row = { id: string; kind: ArchiveKind; refId: string; at: Date; url: string; thumb: string; fromGroup: boolean };
  const rows: Row[] = [
    ...proofs.map((row) => ({
      id: row.id,
      kind: 'deal' as const,
      refId: row.transactionId,
      at: row.createdAt,
      url: `/api/bank/${row.transactionId}/proofs/${row.id}`,
      thumb: `/api/bank/receipts/thumb?v=2&src=proof:${row.transactionId}:${row.id}`,
      fromGroup: Boolean(row.sourceKey),
    })),
    ...receipts.map((row) => ({
      id: row.id,
      kind: row.kind as ArchiveKind,
      refId: row.refId,
      at: row.createdAt,
      url: `/api/bank/groups/media/${row.imageId}`,
      thumb: `/api/bank/receipts/thumb?v=2&src=media:${row.imageId}`,
      fromGroup: Boolean(row.sourceKey),
    })),
    ...[...olderRequests.map((row) => ({ ...row, kind: 'request' as const })), ...olderTiktoks.map((row) => ({ ...row, kind: 'tiktok' as const }))]
      .filter((row) => row.receiptId && !keptImages.has(row.receiptId))
      .map((row) => ({
        id: `own:${row.receiptId}`,
        kind: row.kind,
        refId: row.id,
        at: row.sentAt!,
        url: `/api/bank/groups/media/${row.receiptId}`,
        thumb: `/api/bank/receipts/thumb?v=2&src=media:${row.receiptId}`,
        fromGroup: false,
      })),
  ].filter((row) => !input.source || (input.source === 'group') === row.fromGroup);

  const idsOf = (kind: ArchiveKind) => [...new Set(rows.filter((row) => row.kind === kind).map((row) => row.refId))];
  const receiptIds = rows.map((row) => row.id);
  const [deals, requests, tiktoks, payments, prints] = await Promise.all([
    prisma.transaction.findMany({
      where: { id: { in: idsOf('deal') } },
      select: {
        id: true,
        type: true,
        reference: true,
        recipientName: true,
        counterpartyName: true,
        customer: { select: { fullNameAr: true } },
        createdBy: { select: { fullNameAr: true } },
        payoutAccount: true,
        payoutBankAmount: true,
        toCurrency: true,
        payoutBankChannel: true,
        transferConfirmedAt: true,
      },
    }),
    prisma.bankRequest.findMany({
      where: { id: { in: idsOf('request') } },
      select: { id: true, status: true, chat: true, name: true, account: true, amount: true, currency: true, channel: true, senderName: true, addedByName: true },
    }),
    prisma.tiktokWithdrawal.findMany({
      where: { id: { in: idsOf('tiktok') } },
      select: {
        id: true,
        beneficiaryName: true,
        account: true,
        payoutAmount: true,
        cashAmount: true,
        channel: true,
        sentAt: true,
        createdBy: { select: { fullNameAr: true } },
      },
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
  // Looked up by id, once: a list of thousands stays quick.
  const dealOf = new Map(deals.map((row) => [row.id, row]));
  const requestOf = new Map(requests.map((row) => [row.id, row]));
  const tiktokOf = new Map(tiktoks.map((row) => [row.id, row]));
  const paymentOf = new Map(payments.map((row) => [row.receiptId, row]));
  const printOf = new Map(prints.map((row) => [row.receiptId!, row.reference]));

  const items: ArchivedReceipt[] = [];
  for (const row of rows) {
    let transfer: ArchivedReceipt['transfer'] | null = null;
    let origin: ArchivedReceipt['origin'] = { type: null, by: null, group: null };
    let category: ArchiveCategory = row.kind === 'deal' ? 'machine' : row.kind;
    let sent = false;
    if (row.kind === 'deal') {
      const deal = dealOf.get(row.refId);
      if (deal) {
        transfer = {
          reference: deal.reference,
          name: deal.recipientName?.trim() || nameOf(deal.customer) || deal.counterpartyName?.trim() || null,
          account: deal.payoutAccount,
          amount: figure(deal.payoutBankAmount),
          currency: deal.toCurrency,
          bank: deal.payoutBankChannel,
        };
        origin = { type: deal.type, by: nameOf(deal.createdBy), group: null };
        category = isRemittanceType(deal.type) ? 'remittance' : 'machine';
        sent = Boolean(deal.transferConfirmedAt);
      }
    } else if (row.kind === 'request') {
      const request = requestOf.get(row.refId);
      if (request) {
        transfer = {
          reference: null,
          name: request.name,
          account: request.account,
          amount: figure(request.amount),
          currency: request.currency,
          bank: request.channel,
        };
        origin = { type: null, by: request.senderName?.trim() || request.addedByName, group: groups.get(request.chat) ?? null };
        sent = request.status === 'SENT';
      }
    } else {
      const tiktok = tiktokOf.get(row.refId);
      if (tiktok) {
        transfer = {
          reference: null,
          name: tiktok.beneficiaryName,
          account: tiktok.account,
          amount: figure(tiktok.payoutAmount - tiktok.cashAmount),
          currency: 'ILS',
          bank: tiktok.channel,
        };
        origin = { type: null, by: nameOf(tiktok.createdBy), group: null };
        sent = Boolean(tiktok.sentAt);
      }
    }
    if (!transfer) continue;
    if (asked && asked !== category) continue;
    const payment = paymentOf.get(row.id);
    items.push({
      id: row.id,
      kind: row.kind,
      category,
      refId: row.refId,
      at: row.at.toISOString(),
      url: row.url,
      thumb: row.thumb,
      fromGroup: row.fromGroup,
      transfer,
      sent,
      origin,
      read: {
        amount: payment?.amount ? figure(payment.amount) : null,
        account: payment?.account ?? null,
        reference: printOf.get(row.id) ?? null,
      },
    });
  }

  const query = input.q?.trim() ?? '';
  const found = (query ? items.filter((item) => matches(item, query)) : items).sort((a, b) => b.at.localeCompare(a.at));
  // What the shown ones add up to, by currency: the day's work at a glance.
  const sums = new Map<string, number>();
  for (const item of found) sums.set(item.transfer.currency, (sums.get(item.transfer.currency) ?? 0) + Number(item.transfer.amount || 0));
  return {
    total: found.length,
    sums: [...sums.entries()].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })),
    items: found.slice(0, limit),
  };
}

// ---------------------------------------------------------------------------
// The trail
// ---------------------------------------------------------------------------

export interface TrailStep {
  /** RECORDED | ASKED | ANNOUNCED | FORWARDED | RECEIPT | OTHER_RECEIPTS | REFUSED | SENT | WAITING */
  step: string;
  at: string | null;
  /** The words the screen fills its sentence with: who, where, how. */
  who?: string | null;
  group?: string | null;
  how?: string | null;
  count?: number;
  text?: string | null;
}

/** A transfer followed from where it came to where its receipt went: each step, in order. */
export async function receiptTrail(kind: ArchiveKind, refId: string, receiptId: string) {
  const groups = await groupNames();
  const groupOf = (chat: string | null | undefined) => (chat ? (groups.get(chat) ?? null) : null);
  const steps: TrailStep[] = [];
  const places: { chat: string; waId: string }[] = [];
  let sent: { at: Date | null; by: string | null } = { at: null, by: null };
  let summary: { reference: string | null; name: string | null; account: string | null; amount: string; currency: string; bank: string | null; type: string | null } | null =
    null;

  if (kind === 'deal') {
    const deal = await prisma.transaction.findUnique({
      where: { id: refId },
      select: {
        reference: true,
        type: true,
        status: true,
        createdAt: true,
        createdBy: { select: { fullNameAr: true } },
        customer: { select: { fullNameAr: true } },
        recipientName: true,
        counterpartyName: true,
        payoutAccount: true,
        payoutBankAmount: true,
        toCurrency: true,
        payoutBankChannel: true,
        announcedChat: true,
        announcedMessageId: true,
        copyChat: true,
        copyMessageId: true,
        transferConfirmedAt: true,
        transferConfirmedBy: { select: { fullNameAr: true } },
        branch: { select: { nameAr: true } },
      },
    });
    if (!deal) return null;
    summary = {
      reference: deal.reference,
      name: deal.recipientName?.trim() || nameOf(deal.customer) || deal.counterpartyName?.trim() || null,
      account: deal.payoutAccount,
      amount: figure(deal.payoutBankAmount),
      currency: deal.toCurrency,
      bank: deal.payoutBankChannel,
      type: deal.type,
    };
    steps.push({ step: 'RECORDED', at: deal.createdAt.toISOString(), who: nameOf(deal.createdBy), how: deal.type, group: deal.branch?.nameAr ?? null });
    if (deal.copyChat && deal.copyMessageId) {
      steps.push({ step: 'ANNOUNCED', at: deal.createdAt.toISOString(), group: groupOf(deal.copyChat) });
      places.push({ chat: deal.copyChat, waId: deal.copyMessageId });
    }
    if (deal.announcedChat && deal.announcedMessageId) places.push({ chat: deal.announcedChat, waId: deal.announcedMessageId });
    sent = { at: deal.transferConfirmedAt, by: nameOf(deal.transferConfirmedBy) };
  } else if (kind === 'request') {
    const request = await prisma.bankRequest.findUnique({ where: { id: refId } });
    if (!request) return null;
    summary = {
      reference: null,
      name: request.name,
      account: request.account,
      amount: figure(request.amount),
      currency: request.currency,
      bank: request.channel,
      type: null,
    };
    steps.push({
      step: 'ASKED',
      at: request.createdAt.toISOString(),
      who: request.senderName?.trim() || (request.senderPhone ? `+${request.senderPhone.replace(/@.*/, '')}` : null),
      group: groupOf(request.chat),
      how: request.auto ? 'AUTO' : request.addedByName ? 'BY_HAND' : null,
      text: request.text?.slice(0, 400) ?? null,
    });
    if (!request.auto && request.addedByName) {
      steps.push({ step: 'RECORDED', at: request.createdAt.toISOString(), who: request.addedByName, how: 'REQUEST' });
    }
    places.push({ chat: request.chat, waId: request.waId });
    sent = { at: request.sentAt, by: request.sentByName };
  } else {
    const tiktok = await prisma.tiktokWithdrawal.findUnique({
      where: { id: refId },
      select: {
        beneficiaryName: true,
        account: true,
        payoutAmount: true,
        cashAmount: true,
        channel: true,
        createdAt: true,
        createdBy: { select: { fullNameAr: true } },
        bankChat: true,
        bankMessageId: true,
        announcedChat: true,
        announcedMessageId: true,
        sentAt: true,
        sentByName: true,
      },
    });
    if (!tiktok) return null;
    summary = {
      reference: null,
      name: tiktok.beneficiaryName,
      account: tiktok.account,
      amount: figure(tiktok.payoutAmount - tiktok.cashAmount),
      currency: 'ILS',
      bank: tiktok.channel,
      type: null,
    };
    steps.push({ step: 'RECORDED', at: tiktok.createdAt.toISOString(), who: nameOf(tiktok.createdBy), how: 'TIKTOK' });
    if (tiktok.bankChat && tiktok.bankMessageId) {
      steps.push({ step: 'ANNOUNCED', at: tiktok.createdAt.toISOString(), group: groupOf(tiktok.bankChat) });
      places.push({ chat: tiktok.bankChat, waId: tiktok.bankMessageId });
    }
    if (tiktok.announcedChat && tiktok.announcedMessageId) places.push({ chat: tiktok.announcedChat, waId: tiktok.announcedMessageId });
    sent = { at: tiktok.sentAt, by: tiktok.sentByName };
  }

  // Passed on: from its own message, by whom or by a rule, to which group.
  const forwards = places.length
    ? await prisma.groupForward.findMany({
        where: { OR: places.map((place) => ({ sourceChat: place.chat, sourceWaId: place.waId })) },
        orderBy: { createdAt: 'asc' },
        select: { targetChat: true, targetName: true, auto: true, byName: true, createdAt: true },
      })
    : [];
  for (const forward of forwards) {
    steps.push({
      step: 'FORWARDED',
      at: forward.createdAt.toISOString(),
      group: forward.targetName?.trim() || groupOf(forward.targetChat) || null,
      who: forward.byName,
      how: forward.auto ? 'AUTO' : 'BY_HAND',
    });
  }

  // This receipt: from a group, and whose message it was; or added at the desk, by whom.
  const receipt = await receiptOrigin(kind, refId, receiptId);
  if (receipt) {
    const sender =
      receipt.sourceKey && receipt.sourceKey.includes('|')
        ? await prisma.groupMessage.findUnique({
            where: { chat_waId: { chat: receipt.sourceKey.split('|')[0]!, waId: receipt.sourceKey.split('|')[1]! } },
            select: { senderName: true, senderPhone: true, fromMe: true },
          })
        : null;
    steps.push({
      step: 'RECEIPT',
      at: receipt.at?.toISOString() ?? null,
      how: receipt.sourceKey ? 'GROUP' : 'DESK',
      group: receipt.sourceKey ? groupOf(receipt.sourceKey.split('|')[0]) : null,
      who: receipt.sourceKey
        ? sender?.fromMe
          ? 'المكتب'
          : sender?.senderName?.trim() || (sender?.senderPhone ? `+${sender.senderPhone.replace(/@.*/, '')}` : null)
        : receipt.by,
    });
  }

  // Its other receipts — a transfer paid in parts — and photos refused for it.
  const [others, refused] = await Promise.all([
    kind === 'deal'
      ? prisma.transactionProof.count({ where: { transactionId: refId, kind: 'TRANSFER', id: { not: receiptId } } })
      : prisma.transferReceipt.count({ where: { kind, refId, id: { not: receiptId } } }),
    prisma.receiptRejection.count({ where: { kind, refId } }),
  ]);
  if (others > 0) steps.push({ step: 'OTHER_RECEIPTS', at: null, count: others });
  if (refused > 0) steps.push({ step: 'REFUSED', at: null, count: refused });
  steps.push(sent.at ? { step: 'SENT', at: sent.at.toISOString(), who: sent.by } : { step: 'WAITING', at: null });

  // In the order they happened; steps with no time keep their place at the end.
  const timed = steps.filter((step) => step.at && step.step !== 'SENT').sort((a, b) => a.at!.localeCompare(b.at!));
  const untimed = steps.filter((step) => !step.at || step.step === 'SENT');
  return { summary, steps: [...timed, ...untimed] };
}

/** Where one receipt came from: its message in a group, or the desk, and when. */
async function receiptOrigin(kind: ArchiveKind, refId: string, receiptId: string) {
  if (kind === 'deal') {
    const proof = await prisma.transactionProof.findFirst({
      where: { id: receiptId, transactionId: refId },
      select: { sourceKey: true, createdAt: true, createdById: true },
    });
    if (!proof) return null;
    const by = proof.createdById
      ? nameOf(await prisma.user.findUnique({ where: { id: proof.createdById }, select: { fullNameAr: true } }))
      : null;
    return { sourceKey: proof.sourceKey, at: proof.createdAt, by };
  }
  if (receiptId.startsWith('own:')) return { sourceKey: null, at: null, by: null };
  const row = await prisma.transferReceipt.findFirst({ where: { id: receiptId, refId }, select: { sourceKey: true, createdAt: true } });
  return row ? { sourceKey: row.sourceKey, at: row.createdAt, by: null } : null;
}
