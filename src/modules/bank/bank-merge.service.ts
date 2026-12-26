import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import * as audit from '@/modules/audit/audit.service';
import type { Actor } from '@/modules/exchange/transaction.service';
import { answerInGroup, replyToSent, sendText } from '@/modules/whatsapp/whatsapp.service';
import { canWorkDesk } from './bank.service';
import { BANK_EXECUTE } from './bank-desk';
import { bankGroup } from './group-feed.service';
import { mergedNotice, mergedText, totalOf, UNMERGED_NOTICE, type MergedPart } from './merge-text';
import { messageIdOf } from './request-parts';

const log = createLogger('bank:merge');

/**
 * Two or more waiting transfers sent as one.
 *
 * The bank group is sent one message for them — where the money goes, the one
 * sum, and what it is made of — and that message becomes a request on the
 * desk like any other: passed on, answered with a receipt, marked sent. The
 * transfers it took in wait behind it, off the list, each told in its group
 * that it is not to be sent on its own; when it is sent they are marked sent
 * with it. Taken apart while it waits, they come back as they were.
 *
 * The deals themselves are not touched: a merge is how the desk sends them,
 * not a change to what was recorded.
 */

export type MergeKind = 'deal' | 'request';

export interface MergeInput {
  lines: { kind: MergeKind; id: string }[];
  account: string;
  name: string | null;
  channel: string | null;
}

type Named = Actor & { name: string };

function requireDesk(actor: Actor) {
  if (!canWorkDesk(actor)) throw errors.forbidden(BANK_EXECUTE);
}

/** Where a transfer's message is, and whether the office wrote it. */
interface Place {
  chat: string;
  waId: string;
  ours: boolean;
  author: string | null;
  text: string;
}

interface Part extends MergedPart {
  kind: MergeKind;
  id: string;
  currency: string;
  place: Place | null;
  account: string | null;
  name: string | null;
  channel: string | null;
}

/** A transfer as the merge reads it, refused when it cannot go in one. */
async function partOf(kind: MergeKind, id: string): Promise<Part> {
  const paid = await prisma.transferPayment.count({ where: { kind, refId: id, amount: { not: null } } });
  if (paid > 0) throw errors.conflict('Part of it was already paid', 'errors.mergePartPaid');
  const held = await prisma.ewalletAssignment.count({ where: { refId: id, status: { in: ['ASSIGNED', 'DONE'] } } });
  if (held > 0) throw errors.conflict('It is with a wallet', 'errors.mergeInWallet');
  if (await activeMergeOf(kind, id)) throw errors.conflict('It is merged already', 'errors.mergeAlready');

  if (kind === 'deal') {
    const row = await prisma.transaction.findUnique({
      where: { id },
      select: {
        reference: true,
        status: true,
        type: true,
        payoutBankAmount: true,
        payoutAccount: true,
        payoutBankChannel: true,
        toCurrency: true,
        counterpartyName: true,
        recipientName: true,
        counterpartyPhone: true,
        recipientPhone: true,
        customer: { select: { fullNameAr: true } },
        copyChat: true,
        copyMessageId: true,
        announcedChat: true,
        announcedMessageId: true,
      },
    });
    if (!row) throw errors.notFound('Transaction', id);
    if (row.status !== 'PENDING_TRANSFER' || row.payoutBankAmount <= 0n) {
      throw errors.conflict('It is not waiting on a transfer', 'errors.notPendingTransfer');
    }
    const received = row.type === 'REMITTANCE_IN' || row.type === 'PAYPAL_IN';
    const chat = row.copyChat ?? row.announcedChat;
    const waId = row.copyChat ? row.copyMessageId : row.announcedMessageId;
    return {
      kind,
      id,
      label: row.reference,
      amount: row.payoutBankAmount,
      currency: row.toCurrency,
      place: chat && waId ? { chat, waId, ours: true, author: null, text: '' } : null,
      account: row.payoutAccount ?? (received ? row.recipientPhone : row.counterpartyPhone),
      name: (received ? row.recipientName : null) ?? row.customer?.fullNameAr ?? row.counterpartyName ?? row.recipientName,
      channel: row.payoutBankChannel,
    };
  }

  const row = await prisma.bankRequest.findUnique({ where: { id } });
  if (!row) throw errors.notFound('BankRequest', id);
  if (row.status !== 'PENDING') throw errors.conflict('It is not waiting on a transfer', 'errors.notPendingTransfer');
  if (await prisma.bankMerge.findFirst({ where: { requestId: id, undoneAt: null }, select: { id: true } })) {
    throw errors.conflict('A merged transfer is not merged again', 'errors.mergeAlready');
  }
  const own = await prisma.groupMessage.findFirst({
    where: { chat: row.chat, waId: messageIdOf(row.waId) },
    select: { fromMe: true },
  });
  return {
    kind,
    id,
    label: row.senderName ? `طلب ${row.senderName}` : 'طلب من القروب',
    amount: row.amount,
    currency: row.currency,
    place: { chat: row.chat, waId: messageIdOf(row.waId), ours: own?.fromMe ?? false, author: row.senderJid, text: row.text },
    account: row.account,
    name: row.name,
    channel: row.channel,
  };
}

/** The merge a transfer waits in, if it waits in one. */
export async function activeMergeOf(kind: string, id: string) {
  const member = await prisma.bankMergeMember.findFirst({
    where: { kind, refId: id, merge: { undoneAt: null } },
    select: { merge: { select: { id: true, requestId: true } } },
  });
  return member?.merge ?? null;
}

/** Refused for a transfer merged into another: that one is sent, not this. */
export async function assertNotMerged(kind: string, id: string) {
  if (await activeMergeOf(kind, id)) {
    throw errors.conflict('It waits in a merged transfer', 'errors.mergedSendThat');
  }
}

export interface MergedLinePart {
  kind: MergeKind;
  id: string;
  label: string;
  name: string | null;
  account: string | null;
  amount: bigint;
}

/**
 * The live merges, for the desk: what each merged transfer is made of, by its
 * request's id, and the merged transfer each one taken in waits behind.
 */
export async function mergedParts(): Promise<{ parts: Map<string, { by: string | null; parts: MergedLinePart[] }>; into: Map<string, string> }> {
  const merges = await prisma.bankMerge.findMany({
    where: { undoneAt: null },
    select: { requestId: true, createdByName: true, members: { select: { kind: true, refId: true, amount: true } } },
    take: 500,
    orderBy: { createdAt: 'desc' },
  });
  const members = merges.flatMap((merge) => merge.members);
  const dealIds = members.filter((member) => member.kind === 'deal').map((member) => member.refId);
  const requestIds = members.filter((member) => member.kind === 'request').map((member) => member.refId);
  const [deals, requests] = await Promise.all([
    dealIds.length
      ? prisma.transaction.findMany({
          where: { id: { in: dealIds } },
          select: { id: true, reference: true, payoutAccount: true, counterpartyName: true, recipientName: true, customer: { select: { fullNameAr: true } } },
        })
      : Promise.resolve([]),
    requestIds.length
      ? prisma.bankRequest.findMany({ where: { id: { in: requestIds } }, select: { id: true, name: true, account: true, senderName: true } })
      : Promise.resolve([]),
  ]);
  const parts = new Map<string, { by: string | null; parts: MergedLinePart[] }>();
  const into = new Map<string, string>();
  for (const merge of merges) {
    parts.set(merge.requestId, {
      by: merge.createdByName,
      parts: merge.members.map((member) => {
        into.set(`${member.kind}:${member.refId}`, merge.requestId);
        if (member.kind === 'deal') {
          const deal = deals.find((row) => row.id === member.refId);
          return {
            kind: 'deal' as const,
            id: member.refId,
            label: deal?.reference ?? '',
            name: deal ? (deal.recipientName ?? deal.customer?.fullNameAr ?? deal.counterpartyName) : null,
            account: deal?.payoutAccount ?? null,
            amount: member.amount,
          };
        }
        const request = requests.find((row) => row.id === member.refId);
        return {
          kind: 'request' as const,
          id: member.refId,
          label: request?.senderName ? `طلب ${request.senderName}` : 'طلب من القروب',
          name: request?.name ?? null,
          account: request?.account ?? null,
          amount: member.amount,
        };
      }),
    });
  }
  return { parts, into };
}

/** Said under a transfer's message, and under every copy the office passed on of it. */
async function sayUnder(place: Place | null, text: string) {
  if (!place) return;
  try {
    if (place.ours) await replyToSent(place.chat, place.waId, text);
    else await answerInGroup(place.chat, { id: place.waId, author: place.author, text: place.text }, { text });
  } catch (error) {
    log.warn('Could not write under a merged transfer', { error });
  }
  const copies = await prisma.groupForward.findMany({
    where: { sourceChat: place.chat, sourceWaId: place.waId, targetWaId: { not: null }, reactor: null },
    select: { targetChat: true, targetWaId: true },
  });
  for (const copy of copies) {
    await replyToSent(copy.targetChat, copy.targetWaId!, text).catch((error) =>
      log.warn('Could not write under a passed-on copy of a merged transfer', { error }),
    );
  }
}

/** Merges the transfers into one, sent to the bank group as one message. */
export async function mergeTransfers(input: MergeInput, actor: Named) {
  requireDesk(actor);
  const keys = new Set(input.lines.map((line) => `${line.kind}:${line.id}`));
  if (keys.size < 2) throw errors.precondition('Choose two transfers or more', 'errors.mergeTwo');
  if (keys.size > 20) throw errors.precondition('Too many at once', 'errors.mergeTooMany');
  const account = input.account.trim();
  if (!account) throw errors.validation([{ path: 'account', message: 'Say where it goes' }]);

  const parts: Part[] = [];
  for (const key of keys) {
    const [kind, id] = key.split(':') as [MergeKind, string];
    parts.push(await partOf(kind, id));
  }
  const currency = parts[0]!.currency;
  if (parts.some((part) => part.currency !== currency)) {
    throw errors.precondition('They are in different currencies', 'errors.mergeCurrencies');
  }
  const group = await bankGroup();
  if (!group) throw errors.precondition('No bank transfers group is set', 'errors.mergeNoGroup');

  const name = input.name?.trim() || null;
  const channel = input.channel?.trim() || null;
  const total = totalOf(parts);
  const text = mergedText({ name, account, channel, currency, parts });
  // Nothing is written before WhatsApp took it: a merge the group never saw would hide its transfers.
  const sent = await sendText(group.id, text).catch((error: unknown) => {
    log.warn('The merged transfer could not be sent to the bank group', { error });
    return null;
  });
  const waId = sent?.key?.id;
  if (!waId) throw errors.precondition('WhatsApp did not take the message', 'errors.whatsappNotLinked');

  const fields = { account, name, channel, amount: total, currency, text, auto: false, addedByName: actor.name };
  const request = await prisma.bankRequest
    .create({ data: { chat: group.id, waId, ...fields } })
    .catch(async (error: { code?: string }) => {
      if (error?.code !== 'P2002') throw error;
      return prisma.bankRequest.update({ where: { chat_waId: { chat: group.id, waId } }, data: fields });
    });
  await prisma.bankMerge.create({
    data: {
      requestId: request.id,
      createdById: actor.id,
      createdByName: actor.name,
      members: { create: parts.map((part) => ({ kind: part.kind, refId: part.id, amount: part.amount })) },
    },
  });
  await audit.record({
    action: 'CREATE',
    module: 'bank',
    entityType: 'BankMerge',
    entityId: request.id,
    summaryEn: `Merged ${parts.length} transfers into one`,
    summaryAr: `دمج ${parts.length} حوالات في حوالة واحدة`,
    actor,
    after: { account, name, channel, total: total.toString(), currency, parts: parts.map((part) => `${part.kind}:${part.id}`) },
  });

  const notice = mergedNotice(total, currency);
  for (const part of parts) await sayUnder(part.place, notice);
  log.info('Transfers were merged into one', { count: parts.length });
  return { id: request.id };
}

/** Taken apart while it waits: each transfer waits again on its own, and the group is told. */
export async function unmerge(requestId: string, actor: Named) {
  requireDesk(actor);
  const merge = await prisma.bankMerge.findFirst({ where: { requestId, undoneAt: null } });
  if (!merge) throw errors.notFound('BankMerge', requestId);
  const request = await prisma.bankRequest.findUnique({ where: { id: requestId } });
  if (!request || request.status !== 'PENDING') {
    throw errors.conflict('It was sent already', 'errors.notPendingTransfer');
  }
  const taken = await prisma.bankRequest.updateMany({
    where: { id: requestId, status: 'PENDING' },
    data: { status: 'DISMISSED', dismissedAt: new Date(), dismissedByName: actor.name },
  });
  if (taken.count === 0) throw errors.conflict('It was sent already', 'errors.notPendingTransfer');
  await prisma.bankMerge.update({ where: { id: merge.id }, data: { undoneAt: new Date(), undoneByName: actor.name } });
  await audit.record({
    action: 'UPDATE',
    module: 'bank',
    entityType: 'BankMerge',
    entityId: requestId,
    summaryEn: 'Took a merged transfer apart: its transfers wait on their own again',
    summaryAr: 'إلغاء دمج حوالة: عادت حوالاتها إلى الانتظار كلٌّ وحدها',
    actor,
  });
  await sayUnder({ chat: request.chat, waId: request.waId, ours: true, author: null, text: request.text }, UNMERGED_NOTICE);
  log.info('A merged transfer was taken apart');
  return { id: requestId };
}

/** The office's own account, for what is done in its name once the merged transfer went. */
async function systemActor(who: string): Promise<Named | null> {
  const system = await prisma.user.findFirst({ where: { isSystem: true }, select: { id: true } });
  return system ? { id: system.id, name: `${who} (حوالة مدموجة)`, permissions: [BANK_EXECUTE] } : null;
}

/**
 * The merged transfer was sent: each one it took in is marked sent with it —
 * a deal confirmed, a group's request answered in its group as the office
 * answers any. Those marked sent already are left as they are.
 */
export async function settleMerge(requestId: string, who: string) {
  const merge = await prisma.bankMerge.findFirst({ where: { requestId, undoneAt: null }, include: { members: true } });
  if (!merge) return;
  const request = await prisma.bankRequest.findUnique({ where: { id: requestId }, select: { status: true } });
  if (request?.status !== 'SENT') return;
  const actor = await systemActor(who);
  if (!actor) return;
  const { markSent } = await import('./bank.service');
  const { markRequestSent } = await import('./bank-request.service');
  for (const member of merge.members) {
    try {
      if (member.kind === 'deal') {
        const row = await prisma.transaction.findUnique({ where: { id: member.refId }, select: { status: true } });
        if (row?.status === 'PENDING_TRANSFER') await markSent(member.refId, null, actor);
      } else {
        const row = await prisma.bankRequest.findUnique({ where: { id: member.refId }, select: { status: true } });
        if (row?.status === 'PENDING') await markRequestSent(member.refId, null, actor);
      }
    } catch (error) {
      log.warn('Could not mark a merged transfer sent', { kind: member.kind, error });
    }
  }
  log.info('A merged transfer was sent; its transfers were marked sent with it', { count: merge.members.length });
}

/** The merged transfer put back to waiting: those it took in wait again behind it. */
export async function reopenMerge(requestId: string, who: string) {
  const merge = await prisma.bankMerge.findFirst({ where: { requestId, undoneAt: null }, include: { members: true } });
  if (!merge) return;
  const actor = await systemActor(who);
  if (!actor) return;
  const { reopenSent } = await import('./bank-correction.service');
  for (const member of merge.members) {
    const sent =
      member.kind === 'deal'
        ? (await prisma.transaction.findUnique({ where: { id: member.refId }, select: { status: true } }))?.status === 'POSTED'
        : (await prisma.bankRequest.findUnique({ where: { id: member.refId }, select: { status: true } }))?.status === 'SENT';
    if (!sent) continue;
    await reopenSent(member.kind as MergeKind, member.refId, actor).catch((error) =>
      log.warn('Could not put a merged transfer back to waiting', { kind: member.kind, error }),
    );
  }
}
