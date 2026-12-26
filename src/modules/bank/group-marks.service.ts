import 'server-only';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import { fileHash, keepMedia } from '@/modules/whatsapp/chat-images';
import { messageIdOf, partOf, partsWhere } from './request-parts';
import {
  answerInGroup,
  groups,
  onGroupReaction,
  onGroupSighting,
  onGroupEdit,
  sentByBot,
  type GroupReaction,
  type GroupSighting,
} from '@/modules/whatsapp/whatsapp.service';
import { markSent } from './bank.service';
import {
  addReceipt,
  answerSentInGroup,
  photoHash,
  referenceKey,
  relayReceipt,
  transferName,
  usedElsewhere,
} from './bank-receipts.service';
import { alertManager } from './alerts.service';
import { coverAll, coverOf, hasPartBefore, notePaymentRead, partHeld, transferTarget } from './transfer-payments.service';
import { judgeReceiptPhoto, readReceiptPhoto } from './receipt-reader';
import { sentToLinkedAccount } from './account-match';
import { parseMoney } from '@/core/money/money';
import { bankGroup, executorGroups, watched } from './group-feed.service';
import { activeMergeOf, settleMerge } from './bank-merge.service';
import { markedBy, markOf, wordsOf } from './group-marks';

const log = createLogger('bank:marks');

/**
 * The bank desk read off the groups themselves, so a transfer handled on the
 * phone is handled on the desk too:
 *
 *   ❤️ on a transfer's message    → "passed on" (موجّهة);
 *   👍 on it                      → "sent" (نُفّذت), as the desk's own button;
 *   a reply quoting it, with a photo → that photo is its receipt, and it is sent.
 *
 * The message may be the transfer's own, in the bank transfers group, or the
 * copy the office passed on to a group that carries it out. Anywhere else a
 * reaction is only a reaction: a deal's announcement among the tellers is not
 * the place a transfer is said to be sent.
 */

type Place = { chat: string; waId: string };

type Found = {
  kind: 'deal' | 'request' | 'tiktok';
  id: string;
  waiting: boolean;
  /** Its message as the desk's list knows it: where a "passed on" is written. */
  ref: Place;
  /** Sent, with a receipt, yet paid only in part: still open to a receipt for the rest. */
  partly?: boolean;
  /** A deal reversed and not corrected into another: what answers it is kept on it, and the manager told. */
  reversed?: string;
  /**
   * Several transfers asked in this one message: each of them, in the order
   * written. `id` is the first still waiting; a 👍 does them all, a receipt
   * goes to the one its sum and account name.
   */
  parts?: { id: string; waiting: boolean }[];
};

/** The message, then what it was a copy of, back to where it was first written. */
async function backTo(place: Place): Promise<Place[]> {
  const chain = [place];
  for (let hop = 0; hop < 4; hop++) {
    const last = chain[chain.length - 1]!;
    const from = await prisma.groupForward.findFirst({
      where: { targetChat: last.chat, targetWaId: last.waId },
      select: { sourceChat: true, sourceWaId: true },
    });
    if (!from || chain.some((at) => at.chat === from.sourceChat && at.waId === from.sourceWaId)) break;
    chain.push({ chat: from.sourceChat, waId: from.sourceWaId });
  }
  return chain;
}

/** The transfer a message in a group stands for, if it stands for one where marks count. */
export async function transferOf(place: Place): Promise<Found | null> {
  const chain = await backTo(place);
  // Not a copy the office passed on: only the bank group and the groups that carry transfers out.
  if (chain.length === 1) {
    const [bank, executors] = await Promise.all([bankGroup(), executorGroups()]);
    if (bank?.id !== place.chat && !executors.some((group) => group.id === place.chat)) return null;
  }
  for (const at of chain) {
    // Every request written in this message — one, or several one after another.
    const requests = (
      await prisma.bankRequest.findMany({
        where: { ...partsWhere(at.chat, at.waId), status: { not: 'DISMISSED' } },
        select: { id: true, status: true, waId: true },
        take: 10,
      })
    ).sort((a, b) => partOf(a.waId) - partOf(b.waId));
    if (requests.length > 0) {
      const first = requests.find((entry) => entry.status === 'PENDING') ?? requests[0]!;
      return {
        kind: 'request',
        id: first.id,
        waiting: first.status === 'PENDING',
        ref: at,
        ...(requests.length > 1 ? { parts: requests.map((entry) => ({ id: entry.id, waiting: entry.status === 'PENDING' })) } : {}),
      };
    }
    const tiktok = await prisma.tiktokWithdrawal.findFirst({
      where: {
        deletedAt: null,
        OR: [
          { bankChat: at.chat, bankMessageId: at.waId },
          { announcedChat: at.chat, announcedMessageId: at.waId },
        ],
      },
      select: { id: true, sentAt: true, bankChat: true, bankMessageId: true, announcedChat: true, announcedMessageId: true },
    });
    if (tiktok) {
      return {
        kind: 'tiktok',
        id: tiktok.id,
        waiting: !tiktok.sentAt,
        ref:
          tiktok.bankChat && tiktok.bankMessageId
            ? { chat: tiktok.bankChat, waId: tiktok.bankMessageId }
            : { chat: tiktok.announcedChat!, waId: tiktok.announcedMessageId! },
      };
    }
    const deal = await prisma.transaction.findFirst({
      where: {
        payoutBankAmount: { gt: 0n },
        reversalOfId: null,
        OR: [
          { copyChat: at.chat, copyMessageId: at.waId },
          { announcedChat: at.chat, announcedMessageId: at.waId },
        ],
      },
      select: {
        id: true,
        status: true,
        reference: true,
        correctedToId: true,
        copyChat: true,
        copyMessageId: true,
        announcedChat: true,
        announcedMessageId: true,
      },
    });
    if (deal) {
      // Corrected since its message went out: the receipt, the 👍, belong to the deal it became.
      const now = deal.status === 'REVERSED' ? await correctedDeal(deal) : null;
      return {
        kind: 'deal',
        id: now?.id ?? deal.id,
        ...(deal.status === 'REVERSED' && !now ? { reversed: deal.reference } : {}),
        waiting: (now?.status ?? deal.status) === 'PENDING_TRANSFER',
        // As the desk's line reads it: the transfers group's copy first, else the announcement.
        ref:
          deal.copyChat && deal.copyMessageId
            ? { chat: deal.copyChat, waId: deal.copyMessageId }
            : { chat: deal.announcedChat!, waId: deal.announcedMessageId! },
      };
    }
  }
  return null;
}

/**
 * The transfer a photo in a group was already taken as the receipt of: a
 * second receipt quoting the first — the rest of a transfer paid in two — is
 * for the same transfer. Only a photo the bot took; one it refused, or never
 * tied to a transfer, leads nowhere.
 */
async function transferOfReceipt(place: Place): Promise<Found | null> {
  const sourceKey = `${place.chat}|${place.waId}`;
  const receipt = await prisma.transferReceipt.findUnique({ where: { sourceKey }, select: { kind: true, refId: true } });
  if (receipt?.kind === 'request') {
    const row = await prisma.bankRequest.findUnique({ where: { id: receipt.refId }, select: { id: true, chat: true, waId: true, status: true } });
    if (!row || row.status === 'DISMISSED') return null;
    return { kind: 'request', id: row.id, waiting: row.status === 'PENDING', ref: { chat: row.chat, waId: messageIdOf(row.waId) } };
  }
  if (receipt?.kind === 'tiktok') {
    const row = await prisma.tiktokWithdrawal.findUnique({
      where: { id: receipt.refId },
      select: { id: true, deletedAt: true, sentAt: true, bankChat: true, bankMessageId: true, announcedChat: true, announcedMessageId: true },
    });
    if (!row || row.deletedAt) return null;
    const ref =
      row.bankChat && row.bankMessageId
        ? { chat: row.bankChat, waId: row.bankMessageId }
        : row.announcedChat && row.announcedMessageId
          ? { chat: row.announcedChat, waId: row.announcedMessageId }
          : null;
    return ref ? { kind: 'tiktok', id: row.id, waiting: !row.sentAt, ref } : null;
  }
  const proof = await prisma.transactionProof.findFirst({ where: { sourceKey, kind: 'TRANSFER' }, select: { transactionId: true } });
  if (!proof) return null;
  const deal = await prisma.transaction.findUnique({
    where: { id: proof.transactionId },
    select: { id: true, status: true, copyChat: true, copyMessageId: true, announcedChat: true, announcedMessageId: true },
  });
  // A deal undone since: its receipts are not followed to whatever it became.
  if (!deal || deal.status === 'REVERSED') return null;
  const ref =
    deal.copyChat && deal.copyMessageId
      ? { chat: deal.copyChat, waId: deal.copyMessageId }
      : deal.announcedChat && deal.announcedMessageId
        ? { chat: deal.announcedChat, waId: deal.announcedMessageId }
        : null;
  return ref ? { kind: 'deal', id: deal.id, waiting: deal.status === 'PENDING_TRANSFER', ref } : null;
}

/**
 * The deal a corrected one became, following a correction of a correction.
 * Named on the old deal since corrections began writing it; before that, only
 * in the new deal's note — «مصحّحة من <reference>» — which is read then.
 */
async function correctedDeal(deal: { id: string; reference: string; correctedToId: string | null }): Promise<{ id: string; status: string } | null> {
  let current: { id: string; reference: string; correctedToId: string | null } = deal;
  let found: { id: string; status: string } | null = null;
  for (let hop = 0; hop < 5; hop++) {
    const next = current.correctedToId
      ? await prisma.transaction.findUnique({
          where: { id: current.correctedToId },
          select: { id: true, status: true, reference: true, correctedToId: true },
        })
      : await prisma.transaction.findFirst({
          where: { reversalOfId: null, notes: { contains: `مصحّحة من ${current.reference}` } },
          orderBy: { createdAt: 'asc' },
          select: { id: true, status: true, reference: true, correctedToId: true },
        });
    if (!next || next.id === deal.id) break;
    found = { id: next.id, status: next.status };
    if (next.status !== 'REVERSED') break;
    current = next;
  }
  return found && found.status !== 'REVERSED' ? found : null;
}

/**
 * Something answered a deal that was reversed and not corrected into another:
 * not lost — it stays on that deal, to be seen — but the manager is told, since
 * money may have gone for a deal the office undid.
 */
async function tellReversedAnswered(reference: string, at: Place): Promise<void> {
  await alertManager({
    key: `reversed-answered:${at.chat}:${at.waId}`,
    titleAr: 'رد على صفقة معكوسة',
    bodyAr: `وصل في المجموعة إيصال أو علامة على رسالة الصفقة ${reference}، وهي صفقة معكوسة. حُفظ عليها؛ تأكد هل خرج المال فعلاً.`,
    link: '/bank?tab=receipts',
  }).catch(() => false);
}

/**
 * A receipt taken in a wallet's group: the wallet charged for it, and the
 * group told in a line under the receipt what it paid and what is left —
 * the figure the owner checks against the Jawwal Pay app.
 */
async function chargeWallet(sighting: Pick<GroupSighting, 'chat' | 'waId' | 'fromMe'> & { author?: string | null }, found: Found, amount: string | null) {
  try {
    const { chargeFromGroup } = await import('@/modules/treasury/ewallet.service');
    const charged = await chargeFromGroup({
      chat: sighting.chat,
      kind: found.kind,
      refId: found.id,
      amount: amount ? parseMoney(amount) : null,
    });
    if (!charged) return;
    const { money } = await import('@/modules/treasury/ewallet-statement');
    const unit = charged.currency === 'ILS' ? 'شيكل' : charged.currency;
    const text = [
      `✅ خُصمت من المحفظة: *${money(charged.sent)} ${unit}*${charged.account ? ` — ${charged.account}` : ''}`,
      `💰 المتبقي: *${money(charged.balance)} ${unit}*`,
    ].join('\n');
    await answerInGroup(sighting.chat, { id: sighting.waId, author: sighting.fromMe ? null : (sighting.author ?? null), text: '' }, { text });
  } catch (error) {
    log.warn('Could not charge a wallet for a receipt in its group', { error });
  }
}

/**
 * «استلام 500» written in a wallet's group — with a photo or alone, by anyone
 * in it — booked as money paid into the wallet, and the group told under it
 * what came in and what is left. Only in a group a wallet is linked to; only
 * a first line that is the word and the sum and nothing more.
 */
async function onWalletReceived(
  sighting: Pick<GroupSighting, 'chat' | 'waId' | 'fromMe' | 'author' | 'name' | 'text' | 'forwarded'>,
): Promise<void> {
  if (sighting.forwarded || (sighting.fromMe && sentByBot(sighting.waId))) return;
  const { readReceivedWord } = await import('@/modules/treasury/wallet-received');
  const word = readReceivedWord(sighting.text);
  if (!word) return;
  const { receiveFromGroup } = await import('@/modules/treasury/ewallet.service');
  const booked = await receiveFromGroup({
    chat: sighting.chat,
    waId: sighting.waId,
    amount: parseMoney(word.amount),
    note: word.note ?? (sighting.fromMe ? null : sighting.name?.trim() || null),
  });
  if (!booked) return;
  const { money } = await import('@/modules/treasury/ewallet-statement');
  const unit = booked.currency === 'ILS' ? 'شيكل' : booked.currency;
  const text = [`✅ سُجّل استلام: *${money(booked.received)} ${unit}*`, `💰 المتبقي: *${money(booked.balance)} ${unit}*`].join('\n');
  await answerInGroup(sighting.chat, { id: sighting.waId, author: sighting.fromMe ? null : (sighting.author ?? null), text: '' }, { text }).catch(
    (error) => log.warn('Could not answer a payment into a wallet in its group', { error }),
  );
}

/** «مطابقة» in a wallet's group: the wallet's statement sent back under it, as pictures and text. */
async function onWalletStatementAsk(sighting: GroupSighting): Promise<void> {
  if (sighting.forwarded || sighting.mediaKind || (sighting.fromMe && sentByBot(sighting.waId))) return;
  const { readStatementWord } = await import('@/modules/treasury/statement-word');
  const ask = readStatementWord(sighting.text);
  if (!ask) return;
  const { answerStatementAsk } = await import('@/modules/treasury/ewallet-statement.service');
  await answerStatementAsk({ chat: sighting.chat, waId: sighting.waId, fromMe: sighting.fromMe, author: sighting.author ?? null, ask });
}

const numberOf = (jid: string | null) =>
  jid?.endsWith('@s.whatsapp.net') ? jid.split('@')[0]!.split(':')[0]! : null;

/** Who reacted, kept to take their own mark back: the office's numbers are one. */
const reactorOf = (reaction: GroupReaction) =>
  reaction.fromMe ? 'office' : (reaction.author ?? null);

async function onReaction(reaction: GroupReaction): Promise<void> {
  const reactor = reactorOf(reaction);
  const who =
    reaction.name?.trim() ||
    (numberOf(reaction.author) ? `+${numberOf(reaction.author)}` : null) ||
    (reaction.fromMe ? 'المكتب' : 'واتساب');

  // Taken off: WhatsApp does not say which it was, so a ❤️ this member put is taken back.
  if (!reaction.emoji) {
    if (!reactor) return;
    const found = await transferOf({ chat: reaction.chat, waId: reaction.waId });
    if (!found) return;
    await prisma.groupForward.deleteMany({
      where: { sourceChat: found.ref.chat, sourceWaId: found.ref.waId, reactor },
    });
    return;
  }

  const mark = markOf(reaction.emoji);
  if (!mark) return;
  const found = await transferOf({ chat: reaction.chat, waId: reaction.waId });
  // A 👍 on a deal the office reversed: money may have gone for it — the manager is told.
  if (found?.reversed && mark !== 'forwarded') await tellReversedAnswered(found.reversed, { chat: reaction.chat, waId: reaction.waId });
  // Sent already, or taken off the list: a late reaction changes nothing.
  if (!found?.waiting) return;

  if (mark === 'forwarded') {
    if (!reactor) return;
    const already = await prisma.groupForward.findFirst({
      where: { sourceChat: found.ref.chat, sourceWaId: found.ref.waId, reactor },
      select: { id: true },
    });
    if (already) return;
    await prisma.groupForward.create({
      data: {
        sourceChat: found.ref.chat,
        sourceWaId: found.ref.waId,
        targetChat: reaction.chat,
        targetName: markedBy(reaction.name, numberOf(reaction.author)),
        auto: false,
        byName: who,
        reactor,
      },
    });
    log.info('A transfer was marked passed on by a reaction', { kind: found.kind });
    return;
  }

  // 👍: sent, as the desk's "تم التنفيذ" — the group already holds the word, so the bot adds none.
  // On a message of several transfers, every one of them still waiting.
  if (found.parts) {
    for (const part of found.parts.filter((entry) => entry.waiting)) {
      const one = { ...found, id: part.id, waiting: true };
      if (await heldShort(one)) continue;
      await markDone(one, who, '👍', reaction.chat);
    }
    return;
  }
  if (await heldShort(found)) return;
  await markDone(found, who, '👍', reaction.chat);
}

/**
 * A 👍 on a transfer paid only in part, as its receipts read: not taken as
 * sent. It stays «جزئي» until the rest's receipt comes, or the desk settles
 * the rest by hand. Nothing is written in the group.
 */
async function heldShort(found: Found): Promise<boolean> {
  const held = await partHeld(found.kind, found.id).catch(() => null);
  if (!held) return false;
  log.info('A 👍 on a transfer paid only in part was held', { kind: found.kind });
  return true;
}

/**
 * Sent, as the desk's "تم التنفيذ" would mark it: by a 👍 on the transfer, or by
 * its receipt arriving as a reply to it. The group already holds the word, so
 * the bot adds none; a deal is confirmed in the system's name, with who did it
 * and how written beside it.
 */
async function markDone(found: Found, who: string, how: '👍' | '📎', where: string): Promise<void> {
  if (!found.waiting) return;
  // Merged into another: that one is sent, not this — a mark here changes nothing.
  if (found.kind !== 'tiktok' && (await activeMergeOf(found.kind, found.id))) {
    log.info('A mark on a transfer merged into another was left', { kind: found.kind, how });
    return;
  }
  let marked = false;
  if (found.kind === 'request') {
    const done = await prisma.bankRequest.updateMany({
      where: { id: found.id, status: 'PENDING' },
      data: { status: 'SENT', sentAt: new Date(), sentByName: who },
    });
    marked = done.count > 0;
    if (marked && where !== found.ref.chat) await answerSentInGroup('request', found.id);
    if (marked) await settleMerge(found.id, `${who} (${how} واتساب)`).catch((error) => log.warn('Could not settle a merged transfer', { error }));
  } else if (found.kind === 'tiktok') {
    const done = await prisma.tiktokWithdrawal.updateMany({
      where: { id: found.id, sentAt: null, deletedAt: null },
      data: { sentAt: new Date(), sentByName: who },
    });
    // Done in a group it was passed on to: the transfers group told under its own message, as a deal is.
    marked = done.count > 0;
    if (marked && where !== found.ref.chat) await answerSentInGroup('tiktok', found.id);
  } else {
    // A deal is confirmed in someone's name: the system's, with who reacted written beside it.
    const system = await prisma.user.findFirst({ where: { isSystem: true }, select: { id: true } });
    if (!system) {
      log.warn('No system account to confirm a transfer marked sent by a reaction');
      return;
    }
    await markSent(found.id, null, {
      id: system.id,
      name: `${who} (${how} واتساب)`,
      permissions: ['bank.execute'],
    });
    marked = true;
  }
  forgetOpenTargets();
  // Carried out in a group it was passed on to: the desk told, on whatever page it is.
  if (marked && where !== found.ref.chat) {
    const { tellGroupDone } = await import('./group-done-alerts');
    await tellGroupDone({ kind: found.kind, id: found.id, chat: where, who, how });
  }
  log.info('A transfer was marked sent from the group', { kind: found.kind, how });
}

/**
 * A transfer forwarded by hand, on WhatsApp, from the bank group to another
 * group the office's number is in: found by its words, the same as the
 * original's, and written down as passed on to that group — by whoever
 * forwarded it. From then on a 👍 or a receipt on the copy reaches the transfer.
 */
async function onCopy(sighting: GroupSighting): Promise<void> {
  if (!sighting.forwarded) return;
  const words = wordsOf(sighting.text);
  // Words too few to tell one transfer from another, and no file to know it by: nothing to trace.
  if (words.length < 8 && !sighting.fileHash) return;
  /*
   * Where a transfer is asked for: the transfers group and every group the
   * desk follows. Forwarded from any of them to another group the office is
   * in, it is traced back to the message it copies.
   */
  const sources = (await watched()).filter((group) => group.id !== sighting.chat);
  if (sources.length === 0) return;
  const known = await prisma.groupForward.findFirst({
    where: { targetChat: sighting.chat, targetWaId: sighting.waId },
    select: { id: true },
  });
  if (known) return;

  const recent = await prisma.groupMessage.findMany({
    where: { chat: { in: sources.map((group) => group.id) }, createdAt: { gte: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) } },
    orderBy: { createdAt: 'desc' },
    select: { chat: true, waId: true, text: true, mediaId: true },
    take: 800,
  });
  // By its words; failing those, a photo by its own fingerprint — a screenshot forwarded with nothing written.
  const original =
    (words.length >= 8 ? recent.find((row) => wordsOf(row.text) === words) : undefined) ??
    (sighting.fileHash ? await sameFile(recent, sighting.fileHash) : undefined);
  if (!original) {
    log.info('A forwarded message in a group matched no transfer', { hasWords: words.length >= 8, hasFile: Boolean(sighting.fileHash) });
    return;
  }

  // Written where the desk's line looks: a deal's own message when the bank group's is a copy of it.
  const found = await transferOf({ chat: original.chat, waId: original.waId });
  const source = found?.ref ?? { chat: original.chat, waId: original.waId };
  const name =
    (await executorGroups()).find((group) => group.id === sighting.chat)?.name ||
    (await groups().catch(() => [])).find((group) => group.id === sighting.chat)?.name ||
    null;
  await prisma.groupForward.create({
    data: {
      sourceChat: source.chat,
      sourceWaId: source.waId,
      targetChat: sighting.chat,
      targetName: name,
      targetWaId: sighting.waId,
      auto: false,
      byName:
        sighting.name?.trim() ||
        (sighting.phone ? `+${sighting.phone.split('@')[0]}` : null) ||
        (sighting.fromMe ? 'المكتب' : null),
    },
  });
  log.info('A transfer forwarded by hand on WhatsApp was found', { transfer: Boolean(found) });
}

/**
 * The message whose kept file is this one, the newest first.
 *
 * By the fingerprint each file is kept with — one indexed look-up, however
 * many transfers there are. A file kept before fingerprints were, not yet
 * given its own by the sweep, is read and given it here, once.
 */
async function sameFile<T extends { mediaId: string | null }>(rows: T[], hash: string): Promise<T | undefined> {
  const ids = [...new Set(rows.map((row) => row.mediaId).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return undefined;
  const matched = new Set(
    (await prisma.chatImage.findMany({ where: { id: { in: ids }, sha256: hash }, select: { id: true } })).map((file) => file.id),
  );
  if (matched.size === 0) {
    const unprinted = await prisma.chatImage.findMany({ where: { id: { in: ids }, sha256: null }, select: { id: true }, take: 300 });
    for (const { id } of unprinted) {
      const file = await prisma.chatImage.findUnique({ where: { id }, select: { data: true } });
      if (!file) continue;
      const print = fileHash(file.data);
      await prisma.chatImage.update({ where: { id }, data: { sha256: print } }).catch(() => undefined);
      if (print === hash) matched.add(id);
    }
  }
  return rows.find((row) => row.mediaId !== null && matched.has(row.mediaId));
}

/**
 * Where a transfer's receipts are answered: the transfers group, the groups
 * that carry transfers out, and any group one was passed on to.
 */
async function transferGroup(chat: string): Promise<boolean> {
  const [bank, executors] = await Promise.all([bankGroup(), executorGroups()]);
  if (bank?.id === chat || executors.some((group) => group.id === chat)) return true;
  // A Jawwal Pay wallet's group: transfers are paid there, and their receipts come back there.
  const { walletLinks } = await import('@/modules/treasury/ewallet-statement.service');
  if (Object.values(await walletLinks()).some((link) => link.chat === chat)) return true;
  return Boolean(await prisma.groupForward.findFirst({ where: { targetChat: chat }, select: { id: true } }));
}

/**
 * A photo answering a transfer's message: one more of its receipts — a
 * transfer paid in two parts has two — kept once by the message it came as.
 * Every such photo in a transfer group is also kept by what it answers, so the
 * desk can look for a transfer's receipts again later.
 */
/**
 * The bot's own answer under a transfer — the receipt it carried there, the
 * number and "تم التحويل" under it — is never a receipt of its own: known by
 * the id every picture the bot sends goes with. Not by its words: a person
 * sending the receipt from the office's own phone writes "تم التحويل" too,
 * and that receipt was being dropped.
 */
const fromBot = (sighting: GroupSighting) => sighting.fromMe && sentByBot(sighting.waId);

/** A picture, sent as a photo or as a file (as HD photos and some bank apps send them). */
const isPicture = (sighting: GroupSighting) => sighting.mediaKind === 'image' || sighting.mediaKind === 'document';

/** The photo, fetched once more if the first try failed: a receipt is not lost to one bad download. */
async function fetchPhoto(sighting: GroupSighting): Promise<Photo | null> {
  if (!sighting.download) return null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const file = await sighting.download().catch(() => null);
    if (file) return file.mimeType.startsWith('image/') ? file : null;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  log.warn('A photo answering a transfer could not be downloaded');
  return null;
}

async function onReply(sighting: GroupSighting): Promise<void> {
  if (!sighting.quoted || !isPicture(sighting) || !sighting.download) return;
  if (fromBot(sighting)) return;
  if (!(await transferGroup(sighting.chat))) return;
  if (await receivedInWalletGroup(sighting)) return;
  const file = await fetchPhoto(sighting);
  if (!file) return;
  await takeReceipt(sighting, sighting.quoted, file);
}

/** A photo under «استلام 500» in a wallet's group shows money that came in — never a transfer sent from it. */
async function receivedInWalletGroup(sighting: GroupSighting): Promise<boolean> {
  const { readReceivedWord } = await import('@/modules/treasury/wallet-received');
  if (!readReceivedWord(sighting.text)) return false;
  const { walletLinks } = await import('@/modules/treasury/ewallet-statement.service');
  return Object.values(await walletLinks()).some((link) => link.chat === sighting.chat);
}

type Photo = { bytes: Buffer; mimeType: string };

/** Only the digits of an account, a phone or an IBAN. */
const digitsOf = (value: string | null | undefined) => (value ?? '').replace(/\D/g, '');

/** The same account written two ways: 0598…, 970598…, or an IBAN's tail. */
function sameAccount(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = digitsOf(a);
  const y = digitsOf(b);
  if (x.length < 6 || y.length < 6) return false;
  const tail = Math.min(9, x.length, y.length);
  return x.slice(-tail) === y.slice(-tail);
}

/**
 * A receipt put in a group the office passes transfers on to, without quoting
 * the one it pays: matched to the transfer passed on there in the last day and
 * still waiting, by what the receipt says — the account it went to, else the
 * sum — and taken as though it had quoted it. Nothing is guessed: a photo the
 * receipt reader cannot tie to exactly one of them is left alone.
 */
const LOOSE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** How far back a receipt sent on its own may be for: two days. */
const OPEN_WINDOW_MS = 48 * 60 * 60 * 1000;

type OpenTarget = { found: Found; target: Awaited<ReturnType<typeof transferTarget>> };

/**
 * The open transfers with where each goes, worked out together and held a
 * few seconds: four receipts dropped in a group at once read the same list,
 * not four lists of every transfer and every account. Forgotten as soon as a
 * receipt is taken, so the next photo never sees a transfer that just closed
 * as still open.
 */
let openHeld: { at: number; rows: OpenTarget[] } | null = null;
const OPEN_HELD_MS = 15_000;

async function openTargets(): Promise<OpenTarget[]> {
  if (openHeld && Date.now() - openHeld.at < OPEN_HELD_MS) return openHeld.rows;
  const open = await openTransfers();
  const rows = (await Promise.all(open.map(async (found) => ({ found, target: await transferTarget(found.kind, found.id) })))).filter(
    // Taken in only for a part still to send: kept while there is one.
    (row) => !row.found.partly || Boolean(row.target?.left),
  );
  openHeld = { at: Date.now(), rows };
  return rows;
}

function forgetOpenTargets(): void {
  openHeld = null;
}

/**
 * The transfers of the last two days a receipt may still be for: those waiting
 * to be sent, and those marked sent by hand with no receipt kept — someone
 * pressed «تم التنفيذ» and the receipt came after, or on its own.
 */
async function openTransfers(): Promise<Found[]> {
  const since = new Date(Date.now() - OPEN_WINDOW_MS);
  // Those with a part read: marked sent with a receipt, they may still have the rest to come.
  const paidRows = await prisma.transferPayment.findMany({
    where: { createdAt: { gte: since }, amount: { not: null } },
    select: { kind: true, refId: true },
    distinct: ['kind', 'refId'],
    take: 500,
  });
  const partly = (kind: string) => paidRows.filter((row) => row.kind === kind).map((row) => row.refId);
  const partlySet = new Set(paidRows.map((row) => `${row.kind}:${row.refId}`));
  const [requests, deals, tiktoks] = await Promise.all([
    prisma.bankRequest.findMany({
      where: {
        createdAt: { gte: since },
        OR: [{ status: 'PENDING' }, { status: 'SENT', receiptId: null }, { status: 'SENT', id: { in: partly('request') } }],
      },
      select: { id: true, chat: true, waId: true, status: true, receiptId: true },
      take: 300,
    }),
    prisma.transaction.findMany({
      where: {
        createdAt: { gte: since },
        payoutBankAmount: { gt: 0n },
        status: { in: ['PENDING_TRANSFER', 'POSTED'] },
        copyChat: { not: null },
        copyMessageId: { not: null },
      },
      select: { id: true, status: true, copyChat: true, copyMessageId: true, proofs: { where: { kind: 'TRANSFER' }, select: { id: true }, take: 1 } },
      take: 300,
    }),
    prisma.tiktokWithdrawal.findMany({
      where: {
        createdAt: { gte: since },
        deletedAt: null,
        OR: [{ receiptId: null }, { id: { in: partly('tiktok') } }],
        bankChat: { not: null },
        bankMessageId: { not: null },
      },
      select: { id: true, sentAt: true, receiptId: true, bankChat: true, bankMessageId: true },
      take: 300,
    }),
  ]);
  // Merged into another: a receipt is the merged transfer's, never one it carries.
  const merged = await prisma.bankMergeMember.findMany({ where: { merge: { undoneAt: null } }, select: { kind: true, refId: true }, take: 2000 });
  const inMerge = new Set(merged.map((row) => `${row.kind}:${row.refId}`));
  return [
    // Its message, whichever of the transfers written in it this is.
    ...requests.map((row) => ({
      kind: 'request' as const,
      id: row.id,
      waiting: row.status === 'PENDING',
      ref: { chat: row.chat, waId: messageIdOf(row.waId) },
      ...(row.status === 'SENT' && row.receiptId ? { partly: true } : {}),
    })),
    ...deals
      .filter((row) => row.status === 'PENDING_TRANSFER' || row.proofs.length === 0 || partlySet.has(`deal:${row.id}`))
      .map((row) => ({
        kind: 'deal' as const,
        id: row.id,
        waiting: row.status === 'PENDING_TRANSFER',
        ref: { chat: row.copyChat!, waId: row.copyMessageId! },
        ...(row.status !== 'PENDING_TRANSFER' && row.proofs.length > 0 ? { partly: true } : {}),
      })),
    ...tiktoks.map((row) => ({
      kind: 'tiktok' as const,
      id: row.id,
      waiting: !row.sentAt,
      ref: { chat: row.bankChat!, waId: row.bankMessageId! },
      ...(row.sentAt && row.receiptId ? { partly: true } : {}),
    })),
  ].filter((found) => !inMerge.has(`${found.kind}:${found.id}`));
}

/** The one candidate a receipt reads as: by its account, told apart by the sum when two share it; else, where allowed, by the sum alone. */
export function pickOne<T extends { target: { account: string | null; total: bigint; currency: string; left?: bigint | null } | null }>(
  candidates: T[],
  reading: { account: string | null; amount: string | null; currency: string | null },
  bySumAlone: boolean,
): T | undefined {
  const sum = reading.amount ? parseMoney(reading.amount) : null;
  const sumFits = (entry: T) =>
    Boolean(
      sum &&
        sum > 0n &&
        // The whole sum, or — paid in part — what is left of it.
        (entry.target?.total === sum || entry.target?.left === sum) &&
        (!reading.currency || entry.target!.currency === reading.currency.toUpperCase()),
    );
  const byAccount = reading.account ? candidates.filter((entry) => sameAccount(entry.target?.account, reading.account)) : [];
  if (byAccount.length === 1) return byAccount[0];
  if (byAccount.length > 1) {
    const both = byAccount.filter(sumFits);
    return both.length === 1 ? both[0] : undefined;
  }
  if (!bySumAlone) return undefined;
  const bySum = candidates.filter(sumFits);
  return bySum.length === 1 ? bySum[0] : undefined;
}

/**
 * A receipt put in a group on its own, quoting nothing: in the transfers group,
 * or a group transfers are passed on to. Matched first to a transfer passed on
 * to that very group — by its account, else its sum — and failing that to any
 * transfer of the last two days still open, by its account alone: one exact
 * match, never a guess. Taken then as though it had quoted the transfer, the
 * judge and every check on the way, as a reply is.
 */
async function onLoosePhoto(sighting: GroupSighting): Promise<void> {
  if (sighting.quoted || sighting.fromMe || !isPicture(sighting) || !sighting.download) return;
  if (!(await transferGroup(sighting.chat))) return;
  if (await receivedInWalletGroup(sighting)) return;

  // Passed on to this very group: matched by account, or by the sum alone.
  const copies = await prisma.groupForward.findMany({
    where: { targetChat: sighting.chat, targetWaId: { not: null }, createdAt: { gte: new Date(Date.now() - LOOSE_WINDOW_MS) } },
    orderBy: { createdAt: 'desc' },
    take: 30,
    select: { targetWaId: true },
  });
  const here = new Map<string, { found: Found; waId: string }>();
  for (const copy of copies) {
    const found = await transferOf({ chat: sighting.chat, waId: copy.targetWaId! });
    const key = found ? `${found.kind}:${found.id}` : null;
    if (!found || !key || here.has(key)) continue;
    // Waiting — or marked sent with part of it still to send, the rest's receipt still to come.
    if (found.waiting || (await transferTarget(found.kind, found.id))?.left) here.set(key, { found, waId: copy.targetWaId! });
  }
  const open = (await openTargets()).filter(({ found }) => !here.has(`${found.kind}:${found.id}`));
  if (here.size === 0 && open.length === 0) return;

  const file = await fetchPhoto(sighting);
  if (!file) return;
  const reading = await readReceiptPhoto(file);
  if (!reading.available || (!reading.account && !reading.amount)) return;

  const near = await Promise.all(
    [...here.values()].map(async (entry) => ({ ...entry, target: await transferTarget(entry.found.kind, entry.found.id) })),
  );
  const matched = pickOne(near, reading, true);
  if (matched) {
    log.info('A receipt put in a group without a quote was matched to a transfer passed on there', { kind: matched.found.kind });
    await takeReceipt(sighting, matched.waId, file, undefined, true);
    return;
  }

  // Any open transfer of the last two days — by its account only, which a sum shared by many cannot be.
  if (!reading.account) return;
  const wide = open;
  const one = pickOne(wide, reading, false);
  if (!one) {
    log.info('A receipt put in a group without a quote matched no single transfer; left alone', {
      near: near.length,
      open: wide.length,
    });
    return;
  }
  log.info('A receipt put in a group without a quote was matched to an open transfer by its account', {
    kind: one.found.kind,
    waiting: one.found.waiting,
  });
  await takeReceipt(sighting, one.found.ref.waId, file, one.found, true);
}

/**
 * Receipts sent in the groups for transfers forwarded there by hand before the
 * system could tell where they went — found again. Every photo of the last two
 * days kept as answering a message, not taken yet nor refused, is read: one
 * quoting a transfer's message is taken as any reply is; one quoting a copy the
 * system never knew is matched to the single open transfer its account names —
 * never a guess — and taken then, with every check a receipt goes through.
 */
export async function recoverReceipts(actor: { permissions: string[] }) {
  if (!['bank.execute', 'exchange.transfer.confirm'].some((key) => actor.permissions.includes(key))) {
    const { errors } = await import('@/core/errors/app-error');
    throw errors.forbidden('bank.execute');
  }
  const since = new Date(Date.now() - OPEN_WINDOW_MS);
  const replies = await prisma.groupReply.findMany({
    where: { createdAt: { gte: since } },
    orderBy: { createdAt: 'asc' },
    take: 300,
  });
  const keys = replies.map((reply) => `${reply.chat}|${reply.waId}`);
  const [proofs, receipts, refused] = await Promise.all([
    prisma.transactionProof.findMany({ where: { sourceKey: { in: keys } }, select: { sourceKey: true } }),
    prisma.transferReceipt.findMany({ where: { sourceKey: { in: keys } }, select: { sourceKey: true } }),
    prisma.receiptRejection.findMany({ where: { OR: replies.map((reply) => ({ chat: reply.chat, waId: reply.waId })) }, select: { chat: true, waId: true } }),
  ]);
  const done = new Set([
    ...proofs.map((row) => row.sourceKey!),
    ...receipts.map((row) => row.sourceKey!),
    ...refused.map((row) => `${row.chat}|${row.waId}`),
  ]);
  const left = replies.filter((reply) => !done.has(`${reply.chat}|${reply.waId}`));

  const taken = async (reply: { chat: string; waId: string }) =>
    Boolean(
      (await prisma.transactionProof.findFirst({ where: { sourceKey: `${reply.chat}|${reply.waId}` }, select: { id: true } })) ??
        (await prisma.transferReceipt.findFirst({ where: { sourceKey: `${reply.chat}|${reply.waId}` }, select: { id: true } })),
    );
  let read = 0;
  let linked = 0;
  for (const reply of left) {
    // The cost of reading kept in hand: the most recent stay for the next press.
    if (read >= 60) break;
    const file = await prisma.chatImage.findUnique({ where: { id: reply.mediaId }, select: { data: true, mimeType: true } });
    if (!file || !file.mimeType.startsWith('image/')) continue;
    const photo = { bytes: Buffer.from(file.data), mimeType: file.mimeType, fileName: null };
    const sighting = {
      chat: reply.chat,
      waId: reply.waId,
      fromMe: false,
      name: null,
      phone: null,
      text: '',
      mediaKind: 'image' as const,
      at: reply.createdAt,
    };
    try {
      // Quoting a transfer's own message, or a copy the system knows: taken as the reply it was.
      const quotedTransfer = await transferOf({ chat: reply.chat, waId: reply.quotedWaId });
      if (quotedTransfer) {
        read++;
        await takeReceipt(sighting, reply.quotedWaId, photo);
      } else {
        // Quoting a copy nobody wrote down: its account names the transfer, or it is left.
        // Worked out once for the whole run, and again only after a receipt is taken.
        const wide = await openTargets();
        if (wide.length === 0) break;
        read++;
        const reading = await readReceiptPhoto(photo);
        if (!reading.available || !reading.account) continue;
        const one = pickOne(wide, reading, false);
        if (!one) continue;
        await takeReceipt(sighting, one.found.ref.waId, photo, one.found, true);
      }
      if (await taken(reply)) linked++;
    } catch (error) {
      log.warn('Could not take a receipt found again in a group', { error });
    }
  }
  log.info('Receipts looked for again in the groups', { photos: left.length, read, linked });
  return { photos: left.length, read, linked };
}

/** Where a photo came from, for an alert: the group's name when it is known. */
function groupWord(sighting: GroupSighting): string {
  const name = sighting.name?.trim();
  return name ? ` (من ${name})` : '';
}

/**
 * A photo answering a transfer that was not taken: kept, with why, under the
 * transfer on the desk — where a person can look and take it after all. The
 * group is told nothing; the desk is told in the system's bell.
 */
async function keepRejected(
  sighting: GroupSighting,
  quoted: string,
  file: Photo,
  found: Found,
  why: { verdict: string; reason?: string | null; account?: string | null; amount?: string | null; reference?: string | null },
): Promise<void> {
  try {
    const again = await prisma.receiptRejection.findFirst({ where: { chat: sighting.chat, waId: sighting.waId }, select: { id: true } });
    if (again) return;
    const kept = await keepMedia(file, null);
    if (!kept) return;
    await prisma.receiptRejection.create({
      data: {
        kind: found.kind,
        refId: found.id,
        chat: sighting.chat,
        waId: sighting.waId,
        quotedWaId: quoted,
        mediaId: kept.id,
        verdict: why.verdict,
        reason: why.reason ?? null,
        account: why.account ?? null,
        amount: why.amount ?? null,
        reference: why.reference ?? null,
        senderName: sighting.name?.trim() || (sighting.phone ? `+${sighting.phone.split('@')[0]}` : null),
      },
    });
    // Answered in the group, where the office asked for it: why, never whose or which account.
    void (async () => {
      const { ruleFor, REFUSAL_WORDS } = await import('./group-watch.service');
      const rule = await ruleFor(sighting.chat);
      if (!rule.replyInGroup || rule.paused) return;
      const words = REFUSAL_WORDS[why.verdict];
      if (!words) return;
      const { answerInGroup } = await import('@/modules/whatsapp/whatsapp.service');
      await answerInGroup(
        sighting.chat,
        { id: sighting.waId, author: sighting.author ?? null, text: '' },
        { text: `⚠️ لم يُقبل هذا الإشعار: ${words}. أرسلوا الإشعار الصحيح ردّاً على الحركة.` },
      );
    })().catch((error) => log.warn('Could not answer a refused receipt in its group', { error }));

    // The ones not already alerted: the desk told in the bell, never in the group.
    if (why.verdict === 'FAILED' || why.verdict === 'NOT_A_RECEIPT') {
      const notifications = await import('@/modules/notifications/notifications.service');
      const name = await transferName(found.kind, found.id);
      const input = {
        severity: 'WARNING' as const,
        eventKey: 'bank.receiptRejected',
        module: 'bank',
        titleEn: 'A photo answering a transfer was not taken as its receipt',
        titleAr: 'صورة رُدّ بها على حركة ولم تُقبل كإشعار',
        bodyEn: `${name}: ${why.reason ?? why.verdict}`,
        bodyAr: `${name}${groupWord(sighting)}: ${why.reason ?? 'ليست إشعار تحويل ناجح'}. افتح الحركة لتراها وتعتمدها إن كانت صحيحة.`,
        entityType: 'ReceiptRejection',
        entityId: `${sighting.chat}|${sighting.waId}`,
        link: '/bank',
      };
      await notifications.notify(input, { permission: 'bank.execute' }).catch(() => undefined);
    }
  } catch (error) {
    log.warn('Could not keep a refused receipt', { error });
  }
}

/** A photo taken as the receipt of the message it answers — quoted, or matched. */
async function takeReceipt(
  sighting: GroupSighting,
  quoted: string,
  file: Photo,
  known?: Found,
  /** Sent on its own and matched, not quoted: refused in silence, as such a photo always was. */
  loose = false,
): Promise<void> {
  // Quoted here, it is found by the message; matched from elsewhere, it is given.
  let found = known ?? (await transferOf({ chat: sighting.chat, waId: quoted }));
  if (!found) {
    // Quoting an earlier receipt: the same transfer — unless it is that very photo sent again.
    found = await transferOfReceipt({ chat: sighting.chat, waId: quoted });
    if (found) {
      const again = await prisma.receiptFingerprint.findFirst({
        where: { kind: found.kind, refId: found.id, hash: photoHash(file.bytes) },
        select: { id: true },
      });
      if (again) {
        log.info('A receipt sent again under itself was left alone', { kind: found.kind });
        return;
      }
      log.info('A receipt quoting an earlier receipt was taken for the same transfer', { kind: found.kind, waiting: found.waiting });
    }
  }
  // A photo nobody tied to the transfer is not the desk's to hear about when it is turned away.
  const alert: typeof alertManager = (input) => (loose ? Promise.resolve(false) : alertManager(input));
  const refuse: typeof keepRejected = (...args) => (loose ? Promise.resolve() : keepRejected(...args));
  /*
   * Only the proof of the transfer is taken. An error screen ("mobile not
   * found"), a refusal, a form still open, a receipt to another account, a
   * photo of anything else: sent as a reply, it was taken as the receipt and
   * the transfer closed. Now what is written in it is read against the transfer
   * first, and anything but a completed transfer to its account is left alone —
   * no answer, no mark, not even kept for a later look — and the transfer waits on.
   */
  let reference: string | null = null;
  /** What the judge read, handed on so the sum is not read a second time. */
  let reading: { amount: string | null; account: string | null } | null = null;
  if (found) {
    /*
     * A message of several transfers: the receipt is read first, and taken as
     * the receipt of the one its sum and account name — one of two 500s, or a
     * sum not read, goes to the first still waiting.
     */
    let early: Awaited<ReturnType<typeof judgeReceiptPhoto>> | null = null;
    let earlyTarget: Awaited<ReturnType<typeof transferTarget>> | undefined;
    if (found.parts && found.parts.length > 1) {
      const kind = found.kind;
      const candidates = await Promise.all(found.parts.map(async (part) => ({ part, target: await transferTarget(kind, part.id) })));
      const accounts = new Set(candidates.map((entry) => entry.target?.account ?? ''));
      const shared = accounts.size === 1 ? candidates[0]!.target : null;
      early = await judgeReceiptPhoto(file, shared ? { account: shared.account, amount: null, currency: shared.currency } : null);
      const waiting = candidates.filter((entry) => entry.part.waiting);
      const pool = waiting.length > 0 ? waiting : candidates;
      const chosen = pickOne(pool, { account: early.account, amount: early.amount, currency: null }, true) ?? pool[0]!;
      found = { ...found, id: chosen.part.id, waiting: chosen.part.waiting };
      earlyTarget = chosen.target;
      // Different accounts in the one message: the receipt's account is checked against the one chosen here.
      if (
        !shared &&
        early.verdict === 'SUCCESS' &&
        early.account &&
        earlyTarget?.account &&
        !sameAccount(earlyTarget.account, early.account) &&
        !sentToLinkedAccount(earlyTarget.account, early.account)
      ) {
        early.verdict = 'OTHER_TRANSFER';
      }
      log.info('A receipt for a message of several transfers was matched to one of them', { parts: candidates.length, bySum: Boolean(early.amount) });
    }
    const name = await transferName(found.kind, found.id);
    const where = groupWord(sighting);
    const hash = photoHash(file.bytes);

    // The very same photo, already the receipt of another transfer: refused before it is even read.
    const samePhoto = await usedElsewhere(found.kind, found.id, hash, null);
    if (samePhoto) {
      log.warn('A receipt already used for another transfer was refused', { kind: found.kind });
      await alert({
        key: `dup:${hash}:${found.kind}:${found.id}`,
        titleAr: 'إشعار مكرر — لم يُقبل',
        bodyAr: `أُرسل نفس الإشعار ردّاً على ${name}${where}، وهو مستخدم مسبقاً لـ ${await transferName(samePhoto.kind, samePhoto.refId)}. لم تُعلَّم الحركة منفّذة.`,
        photo: file,
      });
      return;
    }

    const target = earlyTarget !== undefined ? earlyTarget : await transferTarget(found.kind, found.id);
    // Read once: a message of several transfers was read above to choose among them.
    const judged =
      early ??
      (await judgeReceiptPhoto(
        file,
        target
          ? { account: target.account, amount: (Number(target.total) / 1e8).toString(), currency: target.currency }
          : null,
      ));

    // A phone asked, the account it is linked to on the receipt (Bank of Palestine shows the account): the right one.
    if (judged.verdict === 'OTHER_TRANSFER' && sentToLinkedAccount(target?.account, judged.account)) {
      log.info('A receipt to the account a phone is linked to was taken', { kind: found.kind });
      judged.verdict = 'SUCCESS';
    }
    // A completed transfer, but to another account: refused, and said.
    if (judged.verdict === 'OTHER_TRANSFER') {
      await alert({
        key: `other:${hash}`,
        titleAr: 'إشعار برقم حساب مختلف — لم يُقبل',
        bodyAr: `الإشعار المرسل ردّاً على ${name}${where} محوَّل إلى ${judged.account ?? 'رقم آخر'}، والمطلوب ${target?.account ?? '—'}. لم تُعلَّم الحركة منفّذة.`,
        photo: file,
      });
      await refuse(sighting, quoted, file, found, { verdict: 'OTHER_TRANSFER', reason: `محوَّل إلى ${judged.account ?? 'رقم آخر'}`, account: judged.account, amount: judged.amount, reference: judged.reference });
      return;
    }
    // Anything else that is not a completed transfer is left alone, without a word.
    if (judged.verdict !== 'SUCCESS' && judged.verdict !== 'UNKNOWN') {
      log.info('A photo answering a transfer was not its receipt; left out', {
        kind: found.kind,
        verdict: judged.verdict,
        reason: judged.reason,
      });
      await refuse(sighting, quoted, file, found, { verdict: judged.verdict, reason: judged.reason, account: judged.account, amount: judged.amount, reference: judged.reference });
      return;
    }

    if (judged.verdict === 'SUCCESS') {
      // More than was asked for this transfer: refused, and said — a mistake or worse.
      const read = judged.amount ? Number(judged.amount) : null;
      const asked = target ? Number(target.total) / 1e8 : null;
      if (read !== null && asked !== null && asked > 0 && read > asked + 1) {
        await alert({
          key: `over:${hash}`,
          titleAr: 'إشعار بمبلغ أكبر من المطلوب — لم يُقبل',
          bodyAr: `الإشعار المرسل ردّاً على ${name}${where} بمبلغ ${read} ${target?.currency ?? ''}، والمطلوب ${asked}. لم تُعلَّم الحركة منفّذة.`,
          photo: file,
        });
        await refuse(sighting, quoted, file, found, { verdict: 'OVER_AMOUNT', reason: `بمبلغ ${read} والمطلوب ${asked}`, account: judged.account, amount: judged.amount, reference: judged.reference });
        return;
      }
      reading = { amount: judged.amount, account: judged.account };
      // The same transaction, photographed again for another transfer: refused, and said.
      reference = judged.reference;
      const key = referenceKey(reference);
      const sameTransaction = key ? await usedElsewhere(found.kind, found.id, hash, key) : null;
      if (sameTransaction && sameTransaction.by === 'reference') {
        await alert({
          key: `dupref:${key}:${found.kind}:${found.id}`,
          titleAr: 'إشعار مكرر (نفس رقم العملية) — لم يُقبل',
          bodyAr: `الإشعار المرسل ردّاً على ${name}${where} يحمل رقم العملية ${reference}، وهو مستخدم مسبقاً لـ ${await transferName(sameTransaction.kind, sameTransaction.refId)}. لم تُعلَّم الحركة منفّذة.`,
          photo: file,
        });
        await refuse(sighting, quoted, file, found, { verdict: 'DUP_REFERENCE', reason: `رقم العملية ${reference} مستخدم لحركة أخرى`, account: judged.account, amount: judged.amount, reference });
        return;
      }
    }
  }

  await takeAccepted(sighting, quoted, file, found, reference, undefined, reading);
}

/** A receipt taken — by the reader, or by a person at the desk: kept, added, and the transfer closed as it covers it. */
async function takeAccepted(
  sighting: Pick<GroupSighting, 'chat' | 'waId' | 'name' | 'phone' | 'fromMe'>,
  quoted: string,
  file: Photo,
  found: Found | null,
  reference: string | null,
  by?: { actorId: string; who: string },
  reading?: { amount: string | null; account: string | null } | null,
): Promise<boolean> {
  const kept = await keepMedia(file, null);
  if (kept) {
    await prisma.groupReply
      .create({ data: { chat: sighting.chat, waId: sighting.waId, quotedWaId: quoted, mediaId: kept.id } })
      .catch((error: { code?: string }) => {
        if (error?.code !== 'P2002') throw error;
      });
  }
  if (!found) return false;
  if (found.reversed) await tellReversedAnswered(found.reversed, { chat: sighting.chat, waId: sighting.waId });
  const added = await addReceipt(found.kind, found.id, file, {
    sourceKey: `${sighting.chat}|${sighting.waId}`,
    reference,
    readAlready: Boolean(reading?.amount),
    ...(by ? { actorId: by.actorId } : {}),
  });
  if (!added) return false;
  // A transfer may have just closed: the next photo reads the list again.
  forgetOpenTargets();
  // In a Jawwal Pay wallet's own group: paid from that wallet — charged, and what is left said back.
  await chargeWallet(sighting, found, reading?.amount ?? null);
  log.info('A transfer receipt was taken from a reply in a group', { kind: found.kind, byHand: Boolean(by) });
  // Its sum, as read already: the transfer closes without a second reading.
  if (reading?.amount) await notePaymentRead(found.kind, found.id, added, reading);

  /*
   * Paid in parts: the receipt is read before it closes anything. One sent in
   * part already is closed by the desk alone; a receipt short of the sum leaves
   * it open, the group told what is left. Read whole — or not read at all — it
   * is the transfer done, as before.
   */
  /*
   * A receipt that does not close it here — it was marked sent already, by a
   * 👍 or at the desk, or this is a part — is still carried back under the
   * transfer's own message, with the number, when it came in another group.
   */
  const elsewhere = sighting.chat !== found.ref.chat;
  if (await hasPartBefore(found.kind, found.id, added)) {
    // The rest of a transfer paid in parts: read, then all its receipts together — the whole sum come, it is sent.
    const all = found.waiting ? await coverAll(found.kind, found.id, added) : 'unknown';
    if (all === 'whole') {
      log.info('The last part of a transfer came from a group; all its receipts cover it');
      const who =
        by?.who ||
        sighting.name?.trim() ||
        (sighting.phone ? `+${sighting.phone.split('@')[0]}` : null) ||
        (sighting.fromMe ? 'المكتب' : 'واتساب');
      // Sent, as a whole receipt makes it: the transfer's own group answered by the mark itself.
      await markDone(found, who, '📎', sighting.chat);
      return true;
    }
    log.info('A part of a transfer came from a group; some is still to send, or it was not read', { cover: all });
    if (elsewhere) await relayReceipt(found.kind, found.id, file, true);
    return true;
  }
  const cover = found.waiting ? await coverOf(found.kind, found.id, added) : null;
  if (cover === 'short') {
    log.info('A receipt from a group covers only part of its transfer; left open');
    if (elsewhere) await relayReceipt(found.kind, found.id, file, true);
    return true;
  }
  if (!found.waiting) {
    if (elsewhere) await relayReceipt(found.kind, found.id, file, false);
    return true;
  }

  // The bank's receipt is the transfer done: sent, without waiting on a 👍.
  const who =
    by?.who ||
    sighting.name?.trim() ||
    (sighting.phone ? `+${sighting.phone.split('@')[0]}` : null) ||
    (sighting.fromMe ? 'المكتب' : 'واتساب');
  await markDone(found, who, '📎', sighting.chat);
  return true;
}

/** The refused photos under a transfer, the latest first. */
export async function rejectedFor(kind: string, refId: string) {
  const rows = await prisma.receiptRejection.findMany({
    where: { kind, refId, status: 'OPEN' },
    orderBy: { createdAt: 'desc' },
    take: 20,
  });
  return rows.map((row) => ({
    id: row.id,
    mediaId: row.mediaId,
    verdict: row.verdict,
    reason: row.reason,
    account: row.account,
    amount: row.amount,
    reference: row.reference,
    senderName: row.senderName,
    createdAt: row.createdAt.toISOString(),
  }));
}

/**
 * A person at the desk looked at a refused photo and takes it: it becomes the
 * transfer's receipt as though the reader had, the group answered and the
 * transfer closed as it covers it. Or puts it aside, for good.
 */
export async function decideRejected(id: string, action: 'ACCEPT' | 'DISMISS', actor: { id: string; name: string }) {
  const row = await prisma.receiptRejection.findUnique({ where: { id } });
  if (!row || row.status !== 'OPEN') return { ok: false };
  if (action === 'DISMISS') {
    await prisma.receiptRejection.update({ where: { id }, data: { status: 'DISMISSED', decidedById: actor.id, decidedAt: new Date() } });
    return { ok: true };
  }
  const media = await prisma.chatImage.findUnique({ where: { id: row.mediaId }, select: { data: true, mimeType: true } });
  if (!media) return { ok: false };
  const found = await transferOf({ chat: row.chat, waId: row.quotedWaId });
  if (!found || found.kind !== row.kind || found.id !== row.refId) return { ok: false };
  await prisma.receiptRejection.update({ where: { id }, data: { status: 'ACCEPTED', decidedById: actor.id, decidedAt: new Date() } });
  await takeAccepted(
    { chat: row.chat, waId: row.waId, name: row.senderName, phone: null, fromMe: false },
    row.quotedWaId,
    { bytes: Buffer.from(media.data), mimeType: media.mimeType },
    found,
    row.reference,
    { actorId: actor.id, who: actor.name },
    { amount: row.amount, account: row.account },
  );
  log.info('A refused receipt was taken by hand', { kind: row.kind });
  return { ok: true };
}

let registered = false;

/** Reads the marks and the receipts in the groups. Once per process. */
export function registerGroupMarks(): void {
  if (registered) return;
  registered = true;
  onGroupReaction((reaction) =>
    onReaction(reaction).catch((error) => log.warn('Could not read a reaction on a transfer', { error })),
  );
  onGroupSighting((sighting) =>
    onReply(sighting).catch((error) => log.warn('Could not keep a receipt from a group', { error })),
  );
  onGroupSighting((sighting) =>
    onCopy(sighting).catch((error) => log.warn('Could not trace a forwarded transfer', { error })),
  );
  onGroupSighting((sighting) =>
    onLoosePhoto(sighting).catch((error) => log.warn('Could not match a receipt put without a quote', { error })),
  );
  onGroupSighting((sighting) =>
    onWalletReceived(sighting).catch((error) => log.warn('Could not book a payment into a wallet from its group', { error })),
  );
  onGroupSighting((sighting) =>
    onWalletStatementAsk(sighting).catch((error) => log.warn('Could not answer a statement asked for in a wallet group', { error })),
  );
  // «استلام 500» written by editing a message: booked under the message's own id, so once still.
  onGroupEdit((change) =>
    onWalletReceived(change).catch((error) => log.warn('Could not book an edited payment into a wallet', { error })),
  );
}
