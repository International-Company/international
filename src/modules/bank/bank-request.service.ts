import 'server-only';
import { prisma, type DbClient } from '@/core/db/prisma';
import { typedSum } from '@/lib/bank-log-search';
import { messageIdOf, partWaId } from '@/modules/bank/request-parts';
import { containsInsensitive } from '@/core/db/search';
import { errors } from '@/core/errors/app-error';
import * as audit from '@/modules/audit/audit.service';
import { createLogger } from '@/core/logger/logger';
import { transferChannels } from '@/modules/exchange/machine.service';
import { readProofImage } from '@/modules/exchange/proof-image';
import { keepMedia } from '@/modules/whatsapp/chat-images';
import { answerInGroup, reactOn } from '@/modules/whatsapp/whatsapp.service';
import * as settings from '@/modules/settings/settings.service';
import { isLinked } from '@/modules/whatsapp/whatsapp.service';
import { markFor, pickReceipts, renderDismiss, renderWords, sumWords, wayFor } from './sent-reply';
import { sentReply } from './sent-reply.service';
import { addReceipt, receiptFiles } from './bank-receipts.service';
import type { Actor } from '@/modules/exchange/transaction.service';
import { readTransferRequest, readTransferRequests, type ReadRequest } from './transfer-request';
import { dayRange, today } from '@/modules/internal-audit/review.service';

const log = createLogger('bank:requests');

/**
 * Transfers asked for in the followed groups by people outside the system.
 *
 * The bot reads each message from another number for the four lines of a
 * transfer and, when it finds them, puts the request in the desk's list beside
 * the deals' own; one it cannot read is added by hand from the group's panel.
 * Sent, the bot answers the message it came from — "✅ تم التحويل", with the
 * bank's receipt — so whoever asked knows without asking again.
 */

function requireDesk(actor: Actor) {
  if (
    !actor.permissions.includes('bank.execute') &&
    !actor.permissions.includes('exchange.transfer.confirm')
  ) {
    throw errors.forbidden('bank.execute');
  }
}

export interface GroupMessageRef {
  chat: string;
  waId: string;
  senderJid: string | null;
  senderName: string | null;
  senderPhone: string | null;
  text: string;
}

/** What the bot would read off a message, for the hand to correct. */
export async function suggest(text: string): Promise<ReadRequest | null> {
  return readTransferRequest(text, await transferChannels());
}

/**
 * A message from a followed group, read for a transfer: kept as a request when
 * it is one — or as several, one for each transfer written in it, the first
 * under the message's own id and the rest under it marked «~2», «~3».
 */
export async function fromGroup(message: GroupMessageRef, db: DbClient = prisma): Promise<boolean> {
  const reads = readTransferRequests(message.text, await transferChannels(db));
  if (reads.length === 0) return false;
  for (const [index, read] of reads.entries()) {
    await db.bankRequest
      .create({
        data: {
          chat: message.chat,
          waId: partWaId(message.waId, index + 1),
          senderJid: message.senderJid,
          senderName: message.senderName?.slice(0, 120) ?? null,
          senderPhone: message.senderPhone,
          text: message.text.slice(0, 2000),
          account: read.account,
          name: read.name,
          channel: read.channel,
          amount: read.amount,
          currency: read.currency,
          auto: true,
        },
      })
      // Seen twice — by both numbers — each part is kept once.
      .catch((error: { code?: string }) => {
        if (error?.code !== 'P2002') throw error;
      });
  }
  log.info(reads.length > 1 ? 'Several transfer requests were read off one group message' : 'A transfer request was read off a group message', {
    count: reads.length,
  });
  return true;
}

/** The transfers asked while the numbers were down, waiting for the desk to look at, with their group's name. */
export async function lateRequests(actor: Actor) {
  requireDesk(actor);
  const rows = await prisma.lateGroupRequest.findMany({
    where: { status: 'OPEN', createdAt: { gte: new Date(Date.now() - 3 * 24 * 3_600_000) } },
    orderBy: { sentAt: 'asc' },
    take: 200,
  });
  return rows.map((row) => ({
    id: row.id,
    chat: row.chat,
    senderName: row.senderName,
    text: row.text,
    account: row.account,
    name: row.name,
    channel: row.channel,
    amount: row.amount.toString(),
    currency: row.currency,
    sentAt: row.sentAt.toISOString(),
  }));
}

/** One of them added to the desk's list as the bot would have, or put aside. */
export async function decideLate(id: string, action: 'ADD' | 'DISMISS', actor: Actor & { name: string }) {
  requireDesk(actor);
  // Claimed first, so two people pressing at once add it once.
  const claimed = await prisma.lateGroupRequest.updateMany({
    where: { id, status: 'OPEN' },
    data: { status: action === 'ADD' ? 'ADDED' : 'DISMISSED', decidedByName: actor.name, decidedAt: new Date() },
  });
  if (claimed.count === 0) throw errors.conflict('Already decided', 'bankDesk.late.gone');
  if (action === 'DISMISS') return { ok: true };
  const row = await prisma.lateGroupRequest.findUniqueOrThrow({ where: { id } });
  await prisma.bankRequest
    .create({
      data: {
        chat: row.chat,
        waId: row.waId,
        senderJid: row.senderJid,
        senderName: row.senderName,
        senderPhone: row.senderPhone,
        text: row.text,
        account: row.account,
        name: row.name,
        channel: row.channel,
        amount: row.amount,
        currency: row.currency,
        auto: false,
        addedByName: actor.name,
        createdAt: row.sentAt,
      },
    })
    .catch((error: { code?: string }) => {
      if (error?.code !== 'P2002') throw error;
    });
  log.info('A transfer request that arrived late was added to the list', { by: actor.name });
  return { ok: true };
}

/** A group message the bot could not read, added to the desk's list by a person. */
export async function addByHand(
  messageId: string,
  input: { account: string; name: string | null; channel: string | null; amount: bigint; currency: string },
  actor: Actor & { name: string },
) {
  requireDesk(actor);
  const message = await prisma.groupMessage.findUnique({ where: { id: messageId } });
  if (!message) throw errors.notFound('GroupMessage', messageId);
  if (!input.account.trim()) throw errors.validation([{ path: 'account', message: 'Say where it goes' }]);
  if (input.amount <= 0n) {
    throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  }
  const existing = await prisma.bankRequest.findUnique({
    where: { chat_waId: { chat: message.chat, waId: message.waId } },
  });
  const data = {
    account: input.account.trim(),
    name: input.name?.trim() || null,
    channel: input.channel?.trim() || null,
    amount: input.amount,
    currency: input.currency,
  };
  const row = existing
    ? await prisma.bankRequest.update({
        where: { id: existing.id },
        data: {
          ...data,
          status: existing.status === 'DISMISSED' ? 'PENDING' : existing.status,
          ...(existing.status === 'DISMISSED' ? { dismissedAt: null, dismissedByName: null } : {}),
        },
      })
      .then((updated) => {
        // Back on the list: the ❌ put on it when it was taken off comes off.
        if (existing.status === 'DISMISSED') markGroupMessage(updated, null);
        return updated;
      })
    : await prisma.bankRequest.create({
        data: {
          ...data,
          chat: message.chat,
          waId: message.waId,
          senderJid: message.senderJid,
          senderName: message.senderName,
          senderPhone: message.senderPhone,
          text: message.text,
          auto: false,
          addedByName: actor.name,
        },
      });
  return { id: row.id };
}

type RequestRow = Awaited<ReturnType<typeof prisma.bankRequest.findFirstOrThrow>>;

/** A request as the desk's list reads a transfer, with the group it came from. */
export function requestLine(row: RequestRow, groupName: string | null) {
  return {
    id: row.id,
    source: 'group' as const,
    reference: groupName ?? '',
    status:
      row.status === 'SENT' ? 'POSTED' : row.status === 'DISMISSED' ? 'REVERSED' : 'PENDING_TRANSFER',
    kind: 'طلب من القروب',
    at: row.createdAt,
    channel: row.channel,
    account: row.account,
    name: row.name,
    phone: null,
    amount: row.amount,
    currency: row.currency,
    notes: null,
    by: row.senderName ?? (row.senderPhone ? `+${row.senderPhone}` : null),
    sentAt: row.sentAt,
    sentBy: row.sentByName,
    // Set down by hand, or corrected: the forward starts from these fields rather than the words.
    edited: !row.auto || row.editedAt !== null,
    // Asked in the group by a number outside the office: whoever wrote it, and their number.
    // Written by the office itself — a merged transfer, no sender — it is the office's, by whoever merged it.
    origin:
      !row.auto && !row.senderJid && !row.senderPhone
        ? { kind: 'system' as 'system' | 'external', name: row.addedByName, phone: null }
        : {
            kind: 'external' as 'system' | 'external',
            name: row.senderName,
            phone: row.senderPhone,
          },
    // The message it was asked in — one of several transfers in it, or the only one.
    messageRef: { chat: row.chat, waId: messageIdOf(row.waId) } as { chat: string; waId: string } | null,
  };
}

/** The requests for the desk's list: those waiting, those sent today, and those of the days asked for. */
export async function forDesk(
  groupName: (chat: string) => string | null,
  range: { from: Date; to: Date } | null,
  db: DbClient = prisma,
  /** Only the requests asked in this group: the bank transfers group. */
  onlyChat?: string | null,
) {
  // Today as Palestine counts it: the server keeps UTC, two or three hours behind.
  const since = dayRange(today()).from;
  const where = onlyChat ? { chat: onlyChat } : {};
  const [waiting, sent, inRange] = await Promise.all([
    db.bankRequest.findMany({ where: { ...where, status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 300 }),
    db.bankRequest.findMany({ where: { ...where, status: 'SENT', sentAt: { gte: since } }, take: 100 }),
    range
      ? db.bankRequest.findMany({
          where: { ...where, createdAt: { gte: range.from, lte: range.to }, status: { not: 'DISMISSED' } },
          orderBy: { createdAt: 'asc' },
          take: 1000,
        })
      : Promise.resolve(null),
  ]);
  const line = (row: RequestRow) => requestLine(row, groupName(row.chat));
  return { waiting: waiting.map(line), sent: sent.map(line), range: inRange?.map(line) ?? null };
}

/** The requests that match what is looked for, of any day, newest first. */
export async function searchRequests(
  term: string,
  groupName: (chat: string) => string | null,
  db: DbClient = prisma,
  onlyChat?: string | null,
) {
  const words = containsInsensitive(term);
  const sum = typedSum(term);
  const rows = await db.bankRequest.findMany({
    where: {
      ...(onlyChat ? { chat: onlyChat } : {}),
      status: { not: 'DISMISSED' },
      OR: [
        { account: words },
        { name: words },
        { channel: words },
        { senderName: words },
        { senderPhone: words },
        { text: words },
        ...(sum !== null ? [{ amount: sum }] : []),
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return rows.map((row) => requestLine(row, groupName(row.chat)));
}

/** One request in full: the message it was read from, and what was taken from it. */
export async function requestDetail(id: string, actor: Actor, groupName: (chat: string) => string | null) {
  requireDesk(actor);
  const row = await prisma.bankRequest.findUnique({ where: { id } });
  if (!row) throw errors.notFound('BankRequest', id);
  return {
    ...requestLine(row, groupName(row.chat)),
    message: row.text,
    senderPhone: row.senderPhone,
    auto: row.auto,
    addedByName: row.addedByName,
    receiptId: row.receiptId,
  };
}

/**
 * Sent from the bank: the request stops waiting, and the bot answers the message
 * it came from in the group — "✅ تم التحويل", with the bank's receipt under it
 * when there is one — and marks the message ✅.
 */
export async function markRequestSent(id: string, receipt: string | null, actor: Actor & { name: string }) {
  requireDesk(actor);
  const image = receipt ? readProofImage(receipt) : null;
  if (typeof image === 'string') throw errors.precondition('That photo cannot be kept', image);
  const row = await prisma.bankRequest.findUnique({ where: { id } });
  if (!row) throw errors.notFound('BankRequest', id);
  if (row.status !== 'PENDING') {
    throw errors.conflict('This request is not waiting on a transfer', 'errors.notPendingTransfer');
  }
  /*
   * Claimed before anything is said: two presses, two people, or a receipt
   * marked in an executing group at the same moment — only one goes on, so the
   * group is answered once and the receipt kept once.
   */
  const claimed = await prisma.bankRequest.updateMany({
    where: { id, status: 'PENDING' },
    data: { status: 'SENT', sentAt: new Date(), sentByName: actor.name },
  });
  if (claimed.count !== 1) {
    throw errors.conflict('This request is not waiting on a transfer', 'errors.notPendingTransfer');
  }
  // The receipt given now joins those the groups it was passed on to answered it with.
  if (image) {
    try {
      await addReceipt('request', id, image, { actorId: actor.id });
    } catch (error) {
      // Not kept: back to waiting, as it was, for the desk to try again.
      await prisma.bankRequest.updateMany({ where: { id, status: 'SENT' }, data: { status: 'PENDING', sentAt: null, sentByName: null } });
      throw error;
    }
  }

  const quote = { id: messageIdOf(row.waId), author: row.senderJid, text: row.text };
  try {
    // Answered as the office set it: by default every receipt it has, the first with the words under it.
    // Inside the guard: the request is already marked sent, and a failure here must not hide that.
    const reply = await sentReply();
    const all = await receiptFiles('request', id);
    const files = pickReceipts(all, reply.receipts);
    const words = renderWords(reply.words, { account: row.account, amount: sumWords(row.amount, row.currency) });
    // The mark as the office set it, for this group: with a receipt 👍, without one ✅.
    const mark = markFor(reply, all.length ? 'receipt' : 'sent', row.chat);
    if (!reply.reply) {
      // No answer, but the mark all the same when the office keeps marks.
      if (mark) {
        await reactOn(row.chat, { id: messageIdOf(row.waId), fromMe: false, author: row.senderJid }, mark);
      }
    } else {
      if (files.length === 0) await answerInGroup(row.chat, quote, { text: words }, mark ?? undefined);
      for (const [index, file] of files.entries()) {
        await answerInGroup(
          row.chat,
          quote,
          { image: file.bytes, mimetype: file.mimeType, caption: index === 0 ? words : '' },
          index === 0 ? (markFor(reply, 'receipt', row.chat) ?? undefined) : undefined,
        );
      }
    }
  } catch (error) {
    log.warn('Could not answer a transfer request in its group', { error });
  }
  log.info('A transfer request from a group was sent');
  // A merged transfer: those it took in are sent with it.
  const { settleMerge } = await import('./bank-merge.service');
  await settleMerge(id, actor.name).catch((error) => log.warn('Could not settle a merged transfer', { error }));
  return { id };
}

/**
 * What the bot read, corrected by hand: the account, the name, the bank or the
 * sum it got wrong. Only while it waits: one sent is what was sent.
 */
export async function editRequest(
  id: string,
  input: { account: string; name: string | null; channel: string | null; amount: bigint; currency: string },
  actor: Actor,
) {
  requireDesk(actor);
  const row = await prisma.bankRequest.findUnique({ where: { id } });
  if (!row) throw errors.notFound('BankRequest', id);
  if (row.status !== 'PENDING') {
    throw errors.conflict('This request is not waiting on a transfer', 'errors.notPendingTransfer');
  }
  if (!input.account.trim()) throw errors.validation([{ path: 'account', message: 'Say where it goes' }]);
  if (input.amount <= 0n) {
    throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  }
  const { assertNotMerged } = await import('./bank-merge.service');
  await assertNotMerged('request', id);
  // A merged transfer's sum is what it carries: its name, number and bank are put right, not its sum.
  const merged = await prisma.bankMerge.findFirst({ where: { requestId: id, undoneAt: null }, select: { id: true } });
  if (merged && (input.amount !== row.amount || input.currency !== row.currency)) {
    throw errors.precondition('A merged transfer’s sum is the sum of what it carries', 'errors.mergedSumFixed');
  }
  // Changed only while it still waits: one marked sent meanwhile is what was sent.
  const changed = await prisma.bankRequest.updateMany({
    where: { id, status: 'PENDING' },
    data: {
      account: input.account.trim(),
      name: input.name?.trim() || null,
      channel: input.channel?.trim() || null,
      amount: input.amount,
      currency: input.currency,
      editedAt: new Date(),
    },
  });
  if (changed.count === 0) {
    throw errors.conflict('This request is not waiting on a transfer', 'errors.notPendingTransfer');
  }
  await audit.record({
    action: 'UPDATE',
    module: 'bank',
    entityType: 'BankRequest',
    entityId: id,
    summaryEn: 'Put right a transfer request’s details on the bank desk',
    summaryAr: 'تعديل بيانات طلب تحويل من قائمة بنك',
    actor,
    before: { account: row.account, name: row.name, channel: row.channel, amount: row.amount.toString(), currency: row.currency },
    after: { account: input.account.trim(), name: input.name?.trim() || null, channel: input.channel?.trim() || null, amount: input.amount.toString(), currency: input.currency },
  });
  // WhatsApp told: the copies passed on, and a merged transfer's own message.
  const { tellRequestEdited } = await import('./bank-edit.service');
  await tellRequestEdited(id).catch((error) => log.warn('Could not tell WhatsApp of an edited request', { error }));
  return { id };
}

/** Not the desk's: taken off the list, the group told nothing. */
export async function dismiss(id: string, actor: Actor, reason?: string | null) {
  requireDesk(actor);
  // A merged transfer is taken apart, not put aside: its transfers would wait behind nothing.
  const { assertNotMerged } = await import('./bank-merge.service');
  if (await prisma.bankMerge.findFirst({ where: { requestId: id, undoneAt: null }, select: { id: true } })) {
    throw errors.conflict('Take the merge apart instead', 'errors.mergeUseUnmerge');
  }
  await assertNotMerged('request', id);
  const row = await prisma.bankRequest.findUnique({ where: { id } });
  if (!row) throw errors.notFound('BankRequest', id);
  if (row.status === 'SENT') {
    throw errors.conflict('This request was already sent', 'errors.notPendingTransfer');
  }
  // Never over one marked sent meanwhile: the sent transfer would vanish from the desk.
  const dismissed = await prisma.bankRequest.updateMany({
    where: { id, status: { not: 'SENT' } },
    data: {
      status: 'DISMISSED',
      dismissedAt: new Date(),
      // The name as the desk reads it, in Arabic when there is one.
      dismissedByName:
        (await prisma.user.findUnique({ where: { id: actor.id }, select: { fullNameAr: true } }))?.fullNameAr ||
        actor.name,
    },
  });
  if (dismissed.count === 0) {
    throw errors.conflict('This request was already sent', 'errors.notPendingTransfer');
  }
  // The group sees it was put aside: ❌ on its message, unless another transfer in that message still stands.
  markGroupMessage(row, { reason: reason?.trim().slice(0, 300) || null });
  return { id };
}

/**
 * A request taken off the list, told in its group as the office set it («بوت
 * المجموعات»): the words under it, when turned on, and ❌ on its message — the
 * mark only when every transfer asked in that message is off the list, so a
 * message of several, one still waiting or sent, keeps its own. Put back on the
 * list (null), the mark comes off. In the background: the desk never waits on
 * WhatsApp, and a failure only leaves the group untold.
 */
function markGroupMessage(
  row: { chat: string; waId: string; senderJid: string | null; text?: string | null; account?: string; amount?: bigint; currency?: string },
  dismissed: { reason: string | null } | null,
): void {
  void (async () => {
    if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return;
    const reply = await sentReply();
    const message = messageIdOf(row.waId);
    const own = await prisma.groupMessage.findFirst({ where: { chat: row.chat, waId: message }, select: { fromMe: true } });
    const target = { id: message, fromMe: own?.fromMe ?? false, author: row.senderJid };
    if (!dismissed) {
      if (reply.marks) await reactOn(row.chat, target, '');
      return;
    }
    const way = wayFor(reply, row.chat);
    if (way.dismissReply.on) {
      const words = renderDismiss(way.dismissReply.words, {
        account: row.account ?? null,
        amount: row.amount !== undefined ? sumWords(row.amount, row.currency ?? null) : null,
        reason: dismissed.reason,
      });
      await answerInGroup(row.chat, { id: message, author: row.senderJid, text: row.text ?? '' }, { text: words }).catch((error) =>
        log.warn('Could not answer a request taken off the list', { error }),
      );
    }
    const mark = markFor(reply, 'dismissed', row.chat);
    if (!mark) return;
    const standing = await prisma.bankRequest.count({
      where: {
        chat: row.chat,
        OR: [{ waId: message }, { waId: { startsWith: `${message}~` } }],
        status: { not: 'DISMISSED' },
      },
    });
    if (standing > 0) return;
    await reactOn(row.chat, target, mark);
  })().catch((error) => log.warn('Could not mark a request in its group', { error }));
}

/** A request's receipt, to the desk. */
export async function requestReceipt(id: string, actor: Actor) {
  requireDesk(actor);
  const row = await prisma.bankRequest.findUnique({ where: { id }, select: { receiptId: true } });
  if (!row?.receiptId) throw errors.notFound('Receipt', id);
  const file = await prisma.chatImage.findUnique({ where: { id: row.receiptId } });
  if (!file) throw errors.notFound('Receipt', id);
  return file;
}
