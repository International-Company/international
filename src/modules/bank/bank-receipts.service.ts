import 'server-only';
import { createHash } from 'node:crypto';
import { messageIdOf } from '@/modules/bank/request-parts';
import { dealAccount, DEAL_ACCOUNT_SELECT } from './deal-account';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import type { Actor } from '@/modules/exchange/transaction.service';
import { keepMedia } from '@/modules/whatsapp/chat-images';
import * as settings from '@/modules/settings/settings.service';
import { answerInGroup, isLinked, reactOn, reactTo, sendImage, sendText, sentStub } from '@/modules/whatsapp/whatsapp.service';
import { partWords, sentWords } from '@/modules/whatsapp/sent-words';

const log = createLogger('bank:receipts');

/**
 * A transfer's receipts on the bank desk — as many as it took: a payment split
 * in two, a second screenshot, the bank's and Jawwal Pay's. Kept from the desk,
 * and from the groups: every photo answering the transfer's message, in the
 * transfers group or in a group it was passed on to, is its receipt, kept once
 * by the message it came as.
 *
 * A deal's are its TRANSFER proofs; a group's request's and a TikTok
 * withdrawal's are transfer receipts, the first also on the row as before.
 */

export type ReceiptKind = 'deal' | 'request' | 'tiktok';

const DESK = ['bank.execute', 'exchange.transfer.confirm'];
const requireDesk = (actor: Actor) => {
  if (!DESK.some((name) => actor.permissions.includes(name))) throw errors.forbidden('bank.execute');
};

export interface ReceiptFile {
  bytes: Buffer;
  mimeType: string;
}

/** A receipt's photo, known by its bytes. */
export function photoHash(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** A transaction number as compared: letters and digits only, no case. */
export function referenceKey(reference: string | null | undefined): string | null {
  const key = (reference ?? '').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();
  return key.length >= 5 ? key : null;
}

/**
 * The receipt this photo already is, on another transfer: the same photo, or
 * the same transaction number read off another. Null when it is new — or only
 * this transfer's own.
 */
export async function usedElsewhere(
  kind: ReceiptKind,
  id: string,
  hash: string,
  reference: string | null,
): Promise<{ kind: string; refId: string; by: 'photo' | 'reference' } | null> {
  const rows = await prisma.receiptFingerprint.findMany({
    where: { OR: [{ hash }, ...(reference ? [{ reference }] : [])] },
    select: { kind: true, refId: true, hash: true },
    take: 10,
  });
  const other = rows.find((row) => !(row.kind === kind && row.refId === id));
  return other ? { kind: other.kind, refId: other.refId, by: other.hash === hash ? 'photo' : 'reference' } : null;
}

/** A transfer as a person names it: the deal's reference, or who it went to and how much. */
export async function transferName(kind: string, id: string): Promise<string> {
  if (kind === 'deal') {
    const deal = await prisma.transaction.findUnique({ where: { id }, select: { reference: true } });
    return deal?.reference ?? id;
  }
  if (kind === 'request') {
    const row = await prisma.bankRequest.findUnique({ where: { id }, select: { account: true, amount: true, currency: true } });
    return row ? `${row.account} · ${Number(row.amount) / 1e8} ${row.currency}` : id;
  }
  const row = await prisma.tiktokWithdrawal.findUnique({ where: { id }, select: { account: true, payoutAmount: true } });
  return row ? `تيكتوك ${row.account} · ${Number(row.payoutAmount) / 1e8} ILS` : id;
}

/** One more receipt on the transfer; null when this group message was kept already. */
export async function addReceipt(
  kind: ReceiptKind,
  id: string,
  file: ReceiptFile,
  /** readAlready: its sum was read by the judge that took it, so it is not read again. */
  options: { sourceKey?: string | null; actorId?: string | null; reference?: string | null; readAlready?: boolean } = {},
): Promise<string | null> {
  const added = await addReceiptRow(kind, id, file, options);
  if (added) await fingerprintReceipt(kind, id, added, file, options);
  return added;
}

/**
 * A receipt's fingerprint kept, so the same receipt brought for another
 * transfer is found. Given at the desk and already on another transfer, the
 * person is trusted — but the manager is told.
 */
export async function fingerprintReceipt(
  kind: ReceiptKind,
  id: string,
  receiptId: string,
  file: ReceiptFile,
  options: { sourceKey?: string | null; reference?: string | null } = {},
): Promise<void> {
  const hash = photoHash(file.bytes);
  const reference = referenceKey(options.reference);
  if (!options.sourceKey) {
    const elsewhere = await usedElsewhere(kind, id, hash, reference).catch(() => null);
    if (elsewhere) {
      const { alertManager } = await import('./alerts.service');
      void alertManager({
        key: `dup-desk:${hash}:${kind}:${id}`,
        titleAr: 'إشعار مكرر أُرفق من «بنك»',
        bodyAr: `نفس الإشعار مرفق مسبقاً على ${await transferName(elsewhere.kind, elsewhere.refId)}، وأُرفق الآن على ${await transferName(kind, id)}.`,
        photo: file,
      });
    }
  }
  await prisma.receiptFingerprint
    .create({ data: { kind, refId: id, receiptId, hash, reference } })
    .catch((error) => log.warn('Could not keep a receipt’s fingerprint', { error }));
}

async function addReceiptRow(
  kind: ReceiptKind,
  id: string,
  file: ReceiptFile,
  options: { sourceKey?: string | null; actorId?: string | null; readAlready?: boolean },
): Promise<string | null> {
  const sourceKey = options.sourceKey ?? null;
  if (sourceKey) {
    const already =
      kind === 'deal'
        ? await prisma.transactionProof.findFirst({ where: { sourceKey }, select: { id: true } })
        : await prisma.transferReceipt.findUnique({ where: { sourceKey }, select: { id: true } });
    if (already) return null;
  }
  if (kind === 'deal') {
    const proof = await prisma.transactionProof.create({
      data: {
        transactionId: id,
        kind: 'TRANSFER',
        mimeType: file.mimeType,
        size: file.bytes.length,
        data: new Uint8Array(file.bytes),
        createdById: options.actorId ?? null,
        sourceKey,
      },
      select: { id: true },
    });
    if (!options.readAlready) readLater(kind, id);
    markReceipted(kind, id);
    tellCopies(kind, id, proof.id, file);
    // Its customer, if they talk to the office on WhatsApp, sent it there too.
    void import('@/modules/whatsapp/customer-transfer')
      .then((module) => module.tellCustomerTransfer(id))
      .catch((error) => log.warn('Could not send a customer their transfer receipt', { error }));
    return proof.id;
  }
  const kept = await keepMedia(file, null);
  if (!kept) return null;
  const row = await prisma.transferReceipt.create({
    data: { kind, refId: id, imageId: kept.id, sourceKey },
    select: { id: true },
  });
  // The first is also the row's own receipt, as everything that reads one expects.
  if (kind === 'request') {
    await prisma.bankRequest.updateMany({ where: { id, receiptId: null }, data: { receiptId: kept.id } });
  } else {
    await prisma.tiktokWithdrawal.updateMany({ where: { id, receiptId: null }, data: { receiptId: kept.id } });
  }
  if (!options.readAlready) readLater(kind, id);
  markReceipted(kind, id);
  tellCopies(kind, id, row.id, file);
  return row.id;
}

/**
 * Every receipt a transfer gets — answered in a group, given at the desk —
 * answered under its copy in each group it was passed on to for carrying out:
 * the photo, the number it went to and "تم التحويل" ("تم تحويل دفعة" for a
 * part), and a ✅ on the office's own copy. Always, even under a copy the
 * receipt itself answered there. In the background: the receipt never waits.
 */
export function tellCopies(kind: ReceiptKind, id: string, receiptId: string, file: ReceiptFile): void {
  void (async () => {
    if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return;
    const { sentReply } = await import('./sent-reply.service');
    const { forwardFor, renderWords, sentEmoji, sumWords } = await import('./sent-reply');
    const reply = await sentReply();
    // Each group as the office set it: its own way, or the one for every group.
    const copies = (await forwardedCopies(kind, id)).filter((copy) => {
      const way = forwardFor(reply, copy.chat);
      return way.reply || way.marks;
    });
    if (copies.length === 0) return;
    const [payments, account] = await Promise.all([import('./transfer-payments.service'), accountOf(kind, id)]);
    const part =
      (await payments.hasPartBefore(kind, id, receiptId)) || (await payments.coverOf(kind, id, receiptId)) === 'short';
    const target = await payments.transferTarget(kind, id).catch(() => null);
    const amount = target ? sumWords(target.total, target.currency) : null;
    for (const copy of copies) {
      const forward = forwardFor(reply, copy.chat);
      // The sent mark as chosen for this group.
      const done = sentEmoji(reply, copy.chat);
      // A part is said as a part; the whole in the words set for this group.
      const caption = part ? partWords(account) : renderWords(forward.words, { account, amount });
      try {
        if (copy.ours) {
          if (forward.reply) {
            if (forward.withReceipt) await sendImage(copy.chat, file.bytes, caption, sentStub(copy.chat, copy.waId), file.mimeType);
            else await sendText(copy.chat, caption, sentStub(copy.chat, copy.waId));
          }
          if (forward.marks) await reactTo(copy.chat, copy.waId, done).catch(() => undefined);
        } else if (forward.reply) {
          await answerInGroup(
            copy.chat,
            { id: copy.waId, author: copy.author, text: copy.text },
            forward.withReceipt ? { image: file.bytes, mimetype: file.mimeType, caption } : { text: caption },
            forward.marks ? done : undefined,
          );
        } else if (forward.marks) {
          await reactOn(copy.chat, { id: copy.waId, fromMe: false, author: copy.author }, done).catch(() => undefined);
        }
      } catch (error) {
        log.warn('Could not answer a forwarded copy with its receipt', { kind, error });
      }
    }
  })().catch((error) => log.warn('Could not tell the forwarding groups of a receipt', { kind, error }));
}

/** The number a transfer went to, as the desk shows it. */
async function accountOf(kind: ReceiptKind, id: string): Promise<string | null> {
  if (kind === 'deal') {
    const deal = await prisma.transaction.findUnique({ where: { id }, select: DEAL_ACCOUNT_SELECT });
    return deal ? dealAccount(deal) : null;
  }
  if (kind === 'request') {
    return (await prisma.bankRequest.findUnique({ where: { id }, select: { account: true } }))?.account ?? null;
  }
  return (await prisma.tiktokWithdrawal.findUnique({ where: { id }, select: { account: true } }))?.account ?? null;
}

/**
 * The copies of a transfer in the groups it was passed on to for carrying out:
 * by hand — from the desk, or forwarded on the phone — or by a rule to a group
 * that carries transfers out. The latest in each group, and whose it is.
 */
async function forwardedCopies(kind: ReceiptKind, id: string) {
  const places = await messagesOf(kind, id);
  if (places.length === 0) return [];
  const { bankGroup, executorGroups } = await import('./group-feed.service');
  const [bank, list] = await Promise.all([bankGroup(), executorGroups()]);
  const executors = new Set(list.map((group) => group.id));
  const forwards = await prisma.groupForward.findMany({
    where: { OR: places.map((place) => ({ targetChat: place.chat, targetWaId: place.waId })) },
    orderBy: { createdAt: 'desc' },
  });
  const chosen = forwards.filter(
    (entry, index) =>
      entry.targetChat !== bank?.id &&
      (!entry.auto || executors.has(entry.targetChat)) &&
      forwards.findIndex((other) => other.targetChat === entry.targetChat) === index,
  );
  const messages = chosen.length
    ? await prisma.groupMessage.findMany({
        where: { OR: chosen.map((entry) => ({ chat: entry.targetChat, waId: entry.targetWaId! })) },
        select: { chat: true, waId: true, fromMe: true, senderJid: true, text: true },
      })
    : [];
  return chosen.map((entry) => {
    const message = messages.find((row) => row.chat === entry.targetChat && row.waId === entry.targetWaId);
    return {
      chat: entry.targetChat,
      waId: entry.targetWaId!,
      // The office's own copy, sent by the desk or a rule; else a person's forward, answered quoting them.
      ours: message ? message.fromMe : (entry.auto || Boolean(entry.byUserId)) && !entry.reactor,
      author: message?.senderJid ?? null,
      text: message?.text ?? '',
    };
  });
}

/**
 * A receipt joined the transfer: a 👍 on its message in the group, above the
 * answers — the office's copy and the deal's own message, or the member's
 * request — so the group sees at a glance which ones are done. It takes the
 * place of the ❤️ of "passed on" and the ✅ of "sent", as WhatsApp keeps one
 * reaction a number. In the background: the receipt never waits on it.
 */
export function markReceipted(kind: ReceiptKind, id: string): void {
  void (async () => {
    if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return;
    // 👍 as the office set it for each group; none when it keeps no marks there.
    const reply = await (await import('./sent-reply.service')).sentReply();
    const { markFor } = await import('./sent-reply');
    if (kind === 'request') {
      const row = await prisma.bankRequest.findUnique({ where: { id }, select: { chat: true, waId: true, senderJid: true } });
      if (!row) return;
      // A request may be one of several in its message: the mark goes on the message.
      const message = messageIdOf(row.waId);
      const own = await prisma.groupMessage.findFirst({ where: { chat: row.chat, waId: message }, select: { fromMe: true } });
      const mark = markFor(reply, 'receipt', row.chat);
      if (mark) await reactOn(row.chat, { id: message, fromMe: own?.fromMe ?? false, author: row.senderJid }, mark);
      return;
    }
    const marks: [string | null, string | null][] = [];
    if (kind === 'deal') {
      const deal = await prisma.transaction.findUnique({
        where: { id },
        select: { announcedChat: true, announcedMessageId: true, copyChat: true, copyMessageId: true },
      });
      if (!deal) return;
      marks.push([deal.announcedChat, deal.announcedMessageId], [deal.copyChat, deal.copyMessageId]);
    } else {
      const row = await prisma.tiktokWithdrawal.findUnique({ where: { id }, select: { bankChat: true, bankMessageId: true } });
      if (!row) return;
      marks.push([row.bankChat, row.bankMessageId]);
    }
    for (const [chat, messageId] of marks) {
      const mark = chat ? markFor(reply, 'receipt', chat) : null;
      if (chat && messageId && mark) await reactTo(chat, messageId, mark).catch(() => undefined);
    }
  })().catch((error) => log.warn('Could not mark a transfer’s message with its receipt', { kind, error }));
}

/** The new receipt read for its sum in the background; loaded late, as the payments read receipts too. */
function readLater(kind: ReceiptKind, id: string) {
  void import('./transfer-payments.service')
    .then((payments) => payments.syncPayments(kind, id))
    .catch((error) => log.warn('Could not start reading a receipt', { error }));
}

/** Every receipt the transfer carries, oldest first, as the desk shows them. */
export async function listReceipts(kind: ReceiptKind, id: string) {
  if (kind === 'deal') {
    const proofs = await prisma.transactionProof.findMany({
      where: { transactionId: id, kind: 'TRANSFER' },
      orderBy: { createdAt: 'asc' },
      select: { id: true, sourceKey: true, createdAt: true },
    });
    return proofs.map((proof) => ({
      id: proof.id,
      url: `/api/bank/${id}/proofs/${proof.id}`,
      fromGroup: Boolean(proof.sourceKey),
      at: proof.createdAt,
    }));
  }
  const [rows, own] = await Promise.all([
    prisma.transferReceipt.findMany({ where: { kind, refId: id }, orderBy: { createdAt: 'asc' } }),
    kind === 'request'
      ? prisma.bankRequest.findUnique({ where: { id }, select: { receiptId: true } })
      : prisma.tiktokWithdrawal.findUnique({ where: { id }, select: { receiptId: true } }),
  ]);
  // A receipt kept on the row before there could be more than one.
  const older =
    own?.receiptId && !rows.some((row) => row.imageId === own.receiptId)
      ? [{ id: `own:${own.receiptId}`, url: `/api/bank/groups/media/${own.receiptId}`, fromGroup: false, at: null as Date | null }]
      : [];
  return [
    ...older,
    ...rows.map((row) => ({
      id: row.id,
      url: `/api/bank/groups/media/${row.imageId}`,
      fromGroup: Boolean(row.sourceKey),
      at: row.createdAt as Date | null,
    })),
  ];
}

/** The receipts' photos themselves, for sending under the transfer in its group. */
export async function receiptFiles(kind: ReceiptKind, id: string, limit = 6): Promise<ReceiptFile[]> {
  if (kind === 'deal') {
    const proofs = await prisma.transactionProof.findMany({
      where: { transactionId: id, kind: 'TRANSFER' },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { data: true, mimeType: true },
    });
    return proofs.map((proof) => ({ bytes: Buffer.from(proof.data), mimeType: proof.mimeType }));
  }
  const own =
    kind === 'request'
      ? await prisma.bankRequest.findUnique({ where: { id }, select: { receiptId: true } })
      : await prisma.tiktokWithdrawal.findUnique({ where: { id }, select: { receiptId: true } });
  const rows = await prisma.transferReceipt.findMany({
    where: { kind, refId: id },
    orderBy: { createdAt: 'asc' },
    select: { imageId: true },
  });
  const ids = [...new Set([...(own?.receiptId ? [own.receiptId] : []), ...rows.map((row) => row.imageId)])].slice(0, limit);
  const files = await prisma.chatImage.findMany({ where: { id: { in: ids } }, select: { id: true, data: true, mimeType: true } });
  return ids
    .map((imageId) => files.find((file) => file.id === imageId))
    .filter((file): file is NonNullable<typeof file> => Boolean(file) && file!.mimeType.startsWith('image/'))
    .map((file) => ({ bytes: Buffer.from(file.data), mimeType: file.mimeType }));
}

export async function addReceiptByHand(
  kind: ReceiptKind,
  id: string,
  file: ReceiptFile,
  actor: Actor,
  options: { tell?: boolean } = {},
) {
  requireDesk(actor);
  await exists(kind, id);
  await addReceipt(kind, id, file, { actorId: actor.id });
  if (options.tell) await tellGroup(kind, id, file);
  return listReceipts(kind, id);
}

/**
 * A receipt a group it was passed on to answered it with, carried back under
 * the transfer's own message: the photo, the number it went to and "تم
 * التحويل" — or "تم تحويل دفعة" for a part. For the receipt that does not
 * close it there: one that came after it was marked sent, or a part.
 */
export async function relayReceipt(kind: ReceiptKind, id: string, file: ReceiptFile, part: boolean) {
  await tellGroup(kind, id, file, part);
}

/**
 * A receipt given at the desk's sending window, answered under the transfer's
 * own message in its group: the photo, the number it went to and "تم التحويل".
 */
async function tellGroup(kind: ReceiptKind, id: string, file: ReceiptFile, part = false) {
  if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return;
  const { sentReply } = await import('./sent-reply.service');
  const { renderWords } = await import('./sent-reply');
  const reply = await sentReply();
  // The office answers without receipts, or not at all: a later receipt is kept, not carried back.
  if (!reply.reply || reply.receipts === 'none') return;
  const words = part ? partWords : (account: string | null | undefined) => renderWords(reply.words, { account });
  try {
    if (kind === 'request') {
      const row = await prisma.bankRequest.findUnique({ where: { id } });
      if (!row) return;
      await answerInGroup(
        row.chat,
        { id: messageIdOf(row.waId), author: row.senderJid, text: row.text },
        { image: file.bytes, mimetype: file.mimeType, caption: words(row.account) },
      );
      return;
    }
    let chat: string | null = null;
    let messageId: string | null = null;
    let account: string | null = null;
    if (kind === 'deal') {
      const deal = await prisma.transaction.findUnique({
        where: { id },
        select: { ...DEAL_ACCOUNT_SELECT, copyChat: true, copyMessageId: true, announcedChat: true, announcedMessageId: true },
      });
      if (!deal) return;
      chat = deal.copyChat ?? deal.announcedChat;
      messageId = deal.copyChat ? deal.copyMessageId : deal.announcedMessageId;
      account = dealAccount(deal);
    } else {
      const row = await prisma.tiktokWithdrawal.findUnique({
        where: { id },
        select: { account: true, bankChat: true, bankMessageId: true },
      });
      if (!row) return;
      chat = row.bankChat;
      messageId = row.bankMessageId;
      account = row.account;
    }
    if (!chat || !messageId) return;
    await sendImage(chat, file.bytes, words(account), sentStub(chat, messageId), file.mimeType);
  } catch (error) {
    log.warn('Could not answer a transfer with its receipt in its group', { kind, error });
  }
}

/**
 * Sent from another group — its receipt answered the copy passed on there, or
 * a 👍 was put on it — and answered in the transfers group as the desk's button
 * would: every receipt it has under its own message, the first with the number
 * it went to and "تم التحويل"; the words alone when there is none. A deal is
 * answered so by its own "sent"; this is a TikTok withdrawal's and a request's.
 */
export async function answerSentInGroup(kind: 'request' | 'tiktok', id: string): Promise<void> {
  if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return;
  const { sentReply } = await import('./sent-reply.service');
  const { pickReceipts, renderWords, sumWords } = await import('./sent-reply');
  const reply = await sentReply();
  if (!reply.reply) return;
  try {
    const files = pickReceipts(await receiptFiles(kind, id), reply.receipts);
    if (kind === 'request') {
      const row = await prisma.bankRequest.findUnique({ where: { id } });
      if (!row) return;
      const words = renderWords(reply.words, { account: row.account, amount: sumWords(row.amount, row.currency) });
      const quote = { id: messageIdOf(row.waId), author: row.senderJid, text: row.text };
      if (files.length === 0) await answerInGroup(row.chat, quote, { text: words });
      for (const [index, file] of files.entries()) {
        await answerInGroup(row.chat, quote, { image: file.bytes, mimetype: file.mimeType, caption: index === 0 ? words : '' });
      }
      return;
    }
    const row = await prisma.tiktokWithdrawal.findUnique({
      where: { id },
      select: { account: true, payoutAmount: true, cashAmount: true, bankChat: true, bankMessageId: true, announcedChat: true, announcedMessageId: true },
    });
    if (!row) return;
    const chat = row.bankChat && row.bankMessageId ? row.bankChat : row.announcedChat;
    const messageId = row.bankChat && row.bankMessageId ? row.bankMessageId : row.announcedMessageId;
    if (!chat || !messageId) return;
    const words = renderWords(reply.words, { account: row.account, amount: sumWords(row.payoutAmount - row.cashAmount, 'ILS') });
    if (files.length === 0) {
      await sendText(chat, words, sentStub(chat, messageId));
    }
    for (const [index, file] of files.entries()) {
      await sendImage(chat, file.bytes, index === 0 ? words : '', sentStub(chat, messageId), file.mimeType);
    }
  } catch (error) {
    log.warn('Could not answer a transfer sent from another group', { kind, error });
  }
}

export async function removeReceipt(kind: ReceiptKind, id: string, receiptId: string, actor: Actor) {
  requireDesk(actor);
  if (kind === 'deal') {
    await prisma.transactionProof.deleteMany({ where: { id: receiptId, transactionId: id, kind: 'TRANSFER' } });
  } else if (receiptId.startsWith('own:')) {
    const imageId = receiptId.slice(4);
    if (kind === 'request') await prisma.bankRequest.updateMany({ where: { id, receiptId: imageId }, data: { receiptId: null } });
    else await prisma.tiktokWithdrawal.updateMany({ where: { id, receiptId: imageId }, data: { receiptId: null } });
  } else {
    const row = await prisma.transferReceipt.findFirst({ where: { id: receiptId, kind, refId: id } });
    if (row) {
      await prisma.transferReceipt.delete({ where: { id: row.id } });
      // The row's own receipt moves on to the next one, or goes.
      const next = await prisma.transferReceipt.findFirst({ where: { kind, refId: id }, orderBy: { createdAt: 'asc' } });
      const data = { receiptId: next?.imageId ?? null };
      if (kind === 'request') await prisma.bankRequest.updateMany({ where: { id, receiptId: row.imageId }, data });
      else await prisma.tiktokWithdrawal.updateMany({ where: { id, receiptId: row.imageId }, data });
    }
  }
  return listReceipts(kind, id);
}

async function exists(kind: ReceiptKind, id: string) {
  const found =
    kind === 'deal'
      ? await prisma.transaction.findUnique({ where: { id }, select: { id: true } })
      : kind === 'request'
        ? await prisma.bankRequest.findUnique({ where: { id }, select: { id: true } })
        : await prisma.tiktokWithdrawal.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw errors.notFound('Transfer', id);
}

/** The messages a transfer is in: its own in the transfers group, and the copies passed on from it. */
async function messagesOf(kind: ReceiptKind, id: string): Promise<{ chat: string; waId: string }[]> {
  const own: { chat: string | null; waId: string | null }[] = [];
  if (kind === 'deal') {
    const deal = await prisma.transaction.findUnique({
      where: { id },
      select: { copyChat: true, copyMessageId: true, announcedChat: true, announcedMessageId: true },
    });
    if (deal) own.push({ chat: deal.copyChat, waId: deal.copyMessageId }, { chat: deal.announcedChat, waId: deal.announcedMessageId });
  } else if (kind === 'request') {
    const row = await prisma.bankRequest.findUnique({ where: { id }, select: { chat: true, waId: true } });
    if (row) own.push({ chat: row.chat, waId: messageIdOf(row.waId) });
  } else {
    const row = await prisma.tiktokWithdrawal.findUnique({
      where: { id },
      select: { bankChat: true, bankMessageId: true, announcedChat: true, announcedMessageId: true },
    });
    if (row) own.push({ chat: row.bankChat, waId: row.bankMessageId }, { chat: row.announcedChat, waId: row.announcedMessageId });
  }
  const places = own.filter((place): place is { chat: string; waId: string } => Boolean(place.chat && place.waId));
  if (places.length === 0) return [];
  // Passed on from there, by the desk or a rule: the copies the receipts answer, a hop or two away.
  const all = [...places];
  let frontier = places;
  for (let hop = 0; hop < 3 && frontier.length; hop++) {
    const copies = await prisma.groupForward.findMany({
      where: { OR: frontier.map((place) => ({ sourceChat: place.chat, sourceWaId: place.waId })), targetWaId: { not: null } },
      select: { targetChat: true, targetWaId: true },
    });
    frontier = copies
      .map((copy) => ({ chat: copy.targetChat, waId: copy.targetWaId! }))
      .filter((place) => !all.some((known) => known.chat === place.chat && known.waId === place.waId));
    all.push(...frontier);
  }
  return all;
}

/**
 * Looked for again in the groups: every photo kept as answering one of the
 * transfer's messages, there or where it was passed on, taken as a receipt it
 * does not have yet.
 */
export async function collectReceipts(kind: ReceiptKind, id: string, actor: Actor) {
  requireDesk(actor);
  await exists(kind, id);
  const places = await messagesOf(kind, id);
  let added = 0;
  if (places.length > 0) {
    const replies = await prisma.groupReply.findMany({
      where: { OR: places.map((place) => ({ chat: place.chat, quotedWaId: place.waId })) },
      orderBy: { createdAt: 'asc' },
      take: 40,
    });
    for (const reply of replies) {
      const file = await prisma.chatImage.findUnique({ where: { id: reply.mediaId }, select: { data: true, mimeType: true } });
      if (!file || !file.mimeType.startsWith('image/')) continue;
      const kept = await addReceipt(kind, id, { bytes: Buffer.from(file.data), mimeType: file.mimeType }, {
        sourceKey: `${reply.chat}|${reply.waId}`,
      }).catch((error) => {
        log.warn('Could not keep a receipt found in a group', { error });
        return null;
      });
      if (kept) added++;
    }
  }
  return { added, groups: new Set(places.map((place) => place.chat)).size, receipts: await listReceipts(kind, id) };
}
