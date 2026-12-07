import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import type { Prisma } from '@prisma/client';
import { containsInsensitive, wordsIn } from '@/core/db/search';
import { createLogger } from '@/core/logger/logger';
import * as settings from '@/modules/settings/settings.service';
import { deleteUnusedFiles, fingerprintAllOldFiles, fingerprintOldFiles, keepMedia } from '@/modules/whatsapp/chat-images';
import {
  groups as whatsappGroups,
  onGroupSighting,
  sendPassedOn,
  sendPassedOnImage,
  deleteSent,
  reactOn,
  replyToSent,
  answerInGroup,
  isLinked,
  onLateGroupText,
  type GroupSighting,
  type LateGroupText,
} from '@/modules/whatsapp/whatsapp.service';
import type { Actor } from '@/modules/exchange/transaction.service';
import { transferChannels } from '@/modules/exchange/machine.service';
import { fromGroup } from './bank-request.service';
import { readTransferRequest } from './transfer-request';
import { parseRoutes } from '@/modules/whatsapp/group-routes';

const log = createLogger('bank:groups');

/**
 * The bank desk's view of its WhatsApp groups.
 *
 * The bot already sees every message in the groups it is in; this keeps those of
 * the groups the office chose to watch, for a fortnight or so, and every time one
 * is passed on — by a forwarding rule or by a person from the desk — so the desk
 * can follow where a transfer went without opening WhatsApp.
 */

export const WATCHED_SETTING = 'bank.watchedGroups';
export const RETENTION_SETTING = 'bank.groupRetentionDays';
export const EXECUTORS_SETTING = 'bank.executorGroups';

export interface WatchedGroup {
  id: string;
  name: string;
}

/** The groups the office chose to watch, as stored. Anything unreadable is none. */
export function parseWatched(raw: unknown): WatchedGroup[] {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw || '[]');
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (entry): entry is WatchedGroup =>
        Boolean(entry) &&
        typeof (entry as WatchedGroup).id === 'string' &&
        (entry as WatchedGroup).id.endsWith('@g.us'),
    )
    .map((entry) => ({ id: entry.id, name: String(entry.name ?? '').slice(0, 120) }));
}

/**
 * The bank transfers group: the one the WhatsApp settings send the deals'
 * transfers to. The desk's list is the transfers there, so it is always followed.
 */
export async function bankGroup(): Promise<WatchedGroup | null> {
  const route = parseRoutes(await settings.getString('whatsapp.groupRoutes')).BANK_COPY;
  return route?.id ? { id: route.id, name: route.name || 'تحويلات بنك' } : null;
}

export async function watched(): Promise<WatchedGroup[]> {
  const chosen = parseWatched(await settings.get(WATCHED_SETTING));
  const bank = await bankGroup();
  return bank && !chosen.some((group) => group.id === bank.id) ? [bank, ...chosen] : chosen;
}

/** Who may work the desk's view: whoever the settings name, or a manager. */
function requireDesk(actor: Actor) {
  if (
    !actor.permissions.includes('bank.execute') &&
    !actor.permissions.includes('exchange.transfer.confirm')
  ) {
    throw errors.forbidden('bank.execute');
  }
}

// ---------------------------------------------------------------------------
// Keeping what is seen
// ---------------------------------------------------------------------------

async function keep(sighting: GroupSighting): Promise<void> {
  const groups = await watched();
  if (!groups.some((group) => group.id === sighting.chat)) return;

  // A file only for what the desk would open: photos and documents, not voice or video.
  let mediaId: string | null = null;
  if (sighting.download && (sighting.mediaKind === 'image' || sighting.mediaKind === 'document')) {
    const file = await sighting.download().catch(() => null);
    if (file) mediaId = (await keepMedia(file, null))?.id ?? null;
  }

  await prisma.groupMessage
    .create({
      data: {
        chat: sighting.chat,
        waId: sighting.waId,
        fromMe: sighting.fromMe,
        senderName: sighting.name?.slice(0, 120) ?? null,
        senderPhone: sighting.phone?.split('@')[0] ?? null,
        senderJid: sighting.author ?? null,
        text: sighting.text.slice(0, 4000),
        mediaId,
        mediaKind: sighting.mediaKind,
        quotedWaId: sighting.quoted ?? null,
        quotedText: sighting.quotedText?.slice(0, 300) ?? null,
        createdAt: sighting.at,
      },
    })
    // Seen twice — by both numbers, or by the phone and the app — it is kept once.
    .catch((error: { code?: string }) => {
      if (error?.code !== 'P2002') throw error;
    });

  // Someone else asking for a transfer: read for the desk's list. The office's own are deals already.
  if (!sighting.fromMe && sighting.text.trim()) {
    await fromGroup({
      chat: sighting.chat,
      waId: sighting.waId,
      senderJid: sighting.author ?? null,
      senderName: sighting.name,
      senderPhone: sighting.phone?.split('@')[0] ?? null,
      text: sighting.text,
    }).catch((error) => log.warn('Could not read a transfer request', { error }));
  }
}

/**
 * A transfer asked in a watched group while the numbers were down, reaching
 * the link only now: put aside for the desk — never added by itself, for it
 * may have been sent by hand meanwhile. One already on the list is left.
 */
async function keepLate(late: LateGroupText): Promise<void> {
  const groups = await watched();
  if (!groups.some((group) => group.id === late.chat)) return;
  const read = readTransferRequest(late.text, await transferChannels());
  if (!read) return;
  const listed = await prisma.bankRequest.findUnique({ where: { chat_waId: { chat: late.chat, waId: late.waId } }, select: { id: true } });
  if (listed) return;
  await prisma.lateGroupRequest
    .create({
      data: {
        chat: late.chat,
        waId: late.waId,
        senderJid: late.author,
        senderName: late.name?.slice(0, 120) ?? null,
        senderPhone: late.phone?.split('@')[0] ?? null,
        text: late.text.slice(0, 2000),
        account: read.account,
        name: read.name,
        channel: read.channel,
        amount: read.amount,
        currency: read.currency,
        sentAt: late.at,
      },
    })
    .catch((error: { code?: string }) => {
      if (error?.code !== 'P2002') throw error;
    });
  log.info('A transfer request that arrived late was put aside for the desk');
}

/**
 * What was older than the office keeps: the group messages themselves, and
 * their files — but a file only when nothing else points to it. A photo that
 * is also a transfer's receipt, a reply's, a conversation's or a notice's
 * stays as long as that does; receipts, replies and refusals are never
 * deleted here. Files kept before fingerprints were are given theirs too, a
 * few at a time, so a forwarded photo is found by it.
 */
export async function sweep(): Promise<number> {
  const days = Math.max(1, await settings.getNumber(RETENTION_SETTING));
  const before = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const old = await prisma.groupMessage.findMany({
    where: { createdAt: { lt: before } },
    select: { id: true, mediaId: true },
    take: 2000,
  });
  if (old.length > 0) {
    const media = old.map((row) => row.mediaId).filter((id): id is string => Boolean(id));
    await prisma.$transaction(async (tx) => {
      await tx.groupMessage.deleteMany({ where: { id: { in: old.map((row) => row.id) } } });
      // Checked after the messages are gone, inside the same step: what is still pointed to stays.
      await deleteUnusedFiles(media, tx);
      await tx.groupForward.deleteMany({ where: { createdAt: { lt: before } } });
    });
  }
  await fingerprintOldFiles().catch((error) => log.warn('Could not fingerprint old files', { error }));
  return old.length;
}

/** A message passed on, by a rule or by hand. */
export async function recordForward(input: {
  sourceChat: string;
  sourceWaId: string | null | undefined;
  targetChat: string;
  targetName?: string | null;
  targetWaId?: string | null;
  auto: boolean;
  byUserId?: string | null;
  byName?: string | null;
}): Promise<void> {
  if (!input.sourceWaId) return;
  const groups = await watched();
  // Only where the desk looks: from a watched group, or into one.
  if (!groups.some((group) => group.id === input.sourceChat || group.id === input.targetChat)) {
    return;
  }
  await prisma.groupForward.create({
    data: {
      sourceChat: input.sourceChat,
      sourceWaId: input.sourceWaId,
      targetChat: input.targetChat,
      targetName:
        input.targetName ?? groups.find((group) => group.id === input.targetChat)?.name ?? null,
      targetWaId: input.targetWaId ?? null,
      auto: input.auto,
      byUserId: input.byUserId ?? null,
      byName: input.byName ?? null,
    },
  });
}

let registered = false;

/** Listens to the groups for the desk. Once per process. */
export function registerGroupFeed(): void {
  if (registered) return;
  registered = true;
  onGroupSighting((sighting) =>
    keep(sighting).catch((error) => log.warn('Could not keep a group message', { error })),
  );
  onLateGroupText((late) =>
    keepLate(late).catch((error) => log.warn('Could not keep a late transfer request', { error })),
  );
  // Hourly, so a busy group never grows the database past what the office keeps.
  const timer = setInterval(
    () => void sweep().catch((error) => log.warn('Could not clear old group messages', { error })),
    60 * 60 * 1000,
  );
  timer.unref?.();
  // The files kept before fingerprints were, given theirs once the server has settled.
  const first = setTimeout(
    () =>
      void fingerprintAllOldFiles()
        .then((count) => count > 0 && log.info('Old files fingerprinted', { count }))
        .catch((error) => log.warn('Could not fingerprint old files', { error })),
    2 * 60 * 1000,
  );
  first.unref?.();
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** The groups watched, for the desk's tabs. */
export async function feedGroups(actor: Actor) {
  requireDesk(actor);
  return {
    groups: await watched(),
    canChoose: actor.permissions.includes('settings.manage'),
    // The banks a request added by hand may name.
    channels: await transferChannels(),
  };
}

/**
 * Each watched group in a line, for the list beside the conversation: its last
 * message, how many came today, and how many transfers in it are still waiting
 * (in the desk's list, or a deal announced there not yet sent). Reading only.
 */
export async function feedSummary(actor: Actor) {
  requireDesk(actor);
  const groups = await watched();
  const chats = groups.map((group) => group.id);
  if (chats.length === 0) return [];
  // The start of today as Palestine counts it, summer time or not.
  const now = new Date();
  const local = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Hebron' }));
  const offset = local.getTime() - now.getTime();
  local.setHours(0, 0, 0, 0);
  const today = new Date(local.getTime() - offset);
  const [requests, deals] = await Promise.all([
    prisma.bankRequest.findMany({ where: { chat: { in: chats }, status: 'PENDING' }, select: { chat: true } }),
    prisma.transaction.findMany({
      where: { status: 'PENDING_TRANSFER', announcedChat: { in: chats } },
      select: { announcedChat: true },
    }),
  ]);
  return Promise.all(
    groups.map(async (group) => {
      const [last, todayCount] = await Promise.all([
        prisma.groupMessage.findFirst({
          where: { chat: group.id },
          orderBy: { createdAt: 'desc' },
          select: { fromMe: true, senderName: true, senderPhone: true, text: true, mediaKind: true, createdAt: true },
        }),
        prisma.groupMessage.count({ where: { chat: group.id, createdAt: { gte: today } } }),
      ]);
      return {
        id: group.id,
        name: group.name,
        today: todayCount,
        waiting:
          requests.filter((row) => row.chat === group.id).length +
          deals.filter((row) => row.announcedChat === group.id).length,
        last: last
          ? {
              fromMe: last.fromMe,
              sender: last.senderName ?? (last.senderPhone ? `+${last.senderPhone}` : null),
              text: (last.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 90),
              mediaKind: last.mediaKind,
              at: last.createdAt,
            }
          : null,
      };
    }),
  );
}

/** The office chooses which groups the desk sees. */
export async function setWatched(groups: WatchedGroup[], actor: Actor & { name: string }) {
  if (!actor.permissions.includes('settings.manage')) throw errors.forbidden('settings.manage');
  const clean = parseWatched(groups).slice(0, 10);
  await settings.set(WATCHED_SETTING, clean, actor);
  return clean;
}

/** The groups that carry the transfers out, as the manager chose them. */
export async function executorGroups(): Promise<WatchedGroup[]> {
  return parseWatched(await settings.get(EXECUTORS_SETTING));
}

/** The executing groups for the desk, and whether this person may change them. */
export async function executorsFor(actor: Actor) {
  requireDesk(actor);
  return {
    groups: await executorGroups(),
    // Whoever works the desk pins them: the person sending transfers knows where they go.
    canChoose: true,
  };
}

/** The desk, or the manager, pins the groups transfers are passed on to. */
export async function setExecutors(groups: WatchedGroup[], actor: Actor & { name: string }) {
  requireDesk(actor);
  const clean = parseWatched(groups).slice(0, 20);
  await settings.set(EXECUTORS_SETTING, clean, actor);
  return clean;
}

/** Every group the linked numbers are in, to choose from or to forward to. */
export async function allGroups(actor: Actor) {
  requireDesk(actor);
  return (await whatsappGroups()).map((group) => ({ id: group.id, name: group.name }));
}

/**
 * A watched group's latest messages, oldest first, each with the deal it is the
 * message of and where it was passed on to or from.
 */
export async function feed(chat: string, actor: Actor, search?: string | null) {
  requireDesk(actor);
  const groups = await watched();
  if (!groups.some((group) => group.id === chat)) throw errors.notFound('Group', chat);

  const rows = (
    await prisma.groupMessage.findMany({
      // Searched across everything kept, not only the latest shown.
      where: {
        chat,
        ...(search?.trim()
          ? {
              OR: [
                // Every word typed, in any of its spellings, in the words or the sender's name.
                wordsIn<Prisma.GroupMessageWhereInput>(search.trim(), [
                  (match) => ({ text: match }),
                  (match) => ({ senderName: match }),
                ]),
                { senderPhone: { contains: search.trim().replace(/\D/g, '') || search.trim() } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
    })
  ).reverse();
  const ids = rows.map((row) => row.waId);

  const [requests, channels] = await Promise.all([
    prisma.bankRequest.findMany({
      where: { chat, waId: { in: ids } },
      select: { id: true, waId: true, status: true },
    }),
    transferChannels(),
  ]);
  const [deals, outgoing, incoming] = await Promise.all([
    prisma.transaction.findMany({
      where: {
        OR: [
          { announcedChat: chat, announcedMessageId: { in: ids } },
          { copyChat: chat, copyMessageId: { in: ids } },
        ],
      },
      select: {
        id: true,
        reference: true,
        status: true,
        type: true,
        transferConfirmedAt: true,
        announcedMessageId: true,
        copyMessageId: true,
        announcedChat: true,
        copyChat: true,
      },
    }),
    prisma.groupForward.findMany({
      where: { sourceChat: chat, sourceWaId: { in: ids } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.groupForward.findMany({
      where: { targetChat: chat, targetWaId: { in: ids } },
    }),
  ]);
  const nameOf = (id: string) => groups.find((group) => group.id === id)?.name ?? null;

  // What each reply answers: the message itself when it is kept, else the words the reply carried.
  const quotedIds = [...new Set(rows.map((row) => row.quotedWaId).filter((id): id is string => Boolean(id)))];
  const originals = quotedIds.length
    ? await prisma.groupMessage.findMany({
        where: { chat, waId: { in: quotedIds } },
        select: { id: true, waId: true, fromMe: true, senderName: true, senderPhone: true, text: true, mediaKind: true },
      })
    : [];
  const quoteOf = (row: (typeof rows)[number]) => {
    if (!row.quotedWaId) return null;
    const original = originals.find((entry) => entry.waId === row.quotedWaId);
    return {
      id: original?.id ?? null,
      fromMe: original?.fromMe ?? false,
      senderName: original?.senderName ?? null,
      senderPhone: original?.senderPhone ?? null,
      text: original?.text || row.quotedText || (original?.mediaKind === 'image' ? '📷 صورة' : original?.mediaKind ? '📎 ملف' : null),
    };
  };

  return rows.map((row) => {
    const deal = deals.find(
      (entry) =>
        (entry.announcedChat === chat && entry.announcedMessageId === row.waId) ||
        (entry.copyChat === chat && entry.copyMessageId === row.waId),
    );
    const from = incoming.find((entry) => entry.targetWaId === row.waId);
    return {
      id: row.id,
      fromMe: row.fromMe,
      senderName: row.senderName,
      senderPhone: row.senderPhone,
      text: row.text,
      mediaId: row.mediaId,
      mediaKind: row.mediaKind,
      quoted: quoteOf(row),
      at: row.createdAt,
      deal: deal
        ? {
            id: deal.id,
            reference: deal.reference,
            status: deal.status,
            sent: Boolean(deal.transferConfirmedAt),
          }
        : null,
      forwardedTo: outgoing
        .filter((entry) => entry.sourceWaId === row.waId)
        .map((entry) => ({
          group: entry.targetName ?? nameOf(entry.targetChat) ?? entry.targetChat,
          auto: entry.auto,
          by: entry.byName,
          at: entry.createdAt,
        })),
      // In the desk's list, or what the bot would put there were it added.
      request: (() => {
        const found = requests.find((entry) => entry.waId === row.waId);
        return found ? { id: found.id, status: found.status } : null;
      })(),
      suggested:
        !row.fromMe && !requests.some((entry) => entry.waId === row.waId)
          ? (() => {
              const read = readTransferRequest(row.text, channels);
              return read ? { ...read, amount: read.amount.toString() } : null;
            })()
          : null,
      forwardedFrom: from
        ? {
            group: nameOf(from.sourceChat) ?? from.sourceChat,
            auto: from.auto,
            by: from.byName,
          }
        : null,
    };
  });
}

/**
 * A message's way through the groups, for following it: who wrote it where and
 * when; if it is a copy, the message it was passed on from, and that one's own
 * origin, back to whoever first wrote it; every group it was passed on to, by a
 * rule or by whom, and the copy that arrived; the deal it announces; and the
 * request it became in the desk's list, and how far that got.
 */
export async function trace(messageId: string, actor: Actor) {
  requireDesk(actor);
  const groups = await watched();
  const nameOf = (chat: string) => groups.find((group) => group.id === chat)?.name ?? chat;
  const message = await prisma.groupMessage.findUnique({ where: { id: messageId } });
  if (!message) throw errors.notFound('GroupMessage', messageId);

  const point = (row: typeof message) => ({
    id: row.id,
    group: nameOf(row.chat),
    fromMe: row.fromMe,
    senderName: row.senderName,
    senderPhone: row.senderPhone,
    text: row.text,
    mediaId: row.mediaId,
    mediaKind: row.mediaKind,
    at: row.createdAt,
  });

  // Back to where it began: each copy's forward names the message it was passed on from.
  const origins: (ReturnType<typeof point> & { how: { auto: boolean; by: string | null; at: Date } })[] = [];
  let current = message;
  for (let step = 0; step < 6; step += 1) {
    const forward = await prisma.groupForward.findFirst({
      where: { targetChat: current.chat, targetWaId: current.waId },
    });
    if (!forward) break;
    const source = await prisma.groupMessage.findUnique({
      where: { chat_waId: { chat: forward.sourceChat, waId: forward.sourceWaId } },
    });
    const how = { auto: forward.auto, by: forward.byName, at: forward.createdAt };
    if (!source) {
      origins.unshift({
        id: '',
        group: nameOf(forward.sourceChat),
        fromMe: false,
        senderName: null,
        senderPhone: null,
        text: '',
        mediaId: null,
        mediaKind: null,
        at: forward.createdAt,
        how,
      });
      break;
    }
    origins.unshift({ ...point(source), how });
    current = source;
  }

  // Where it went from here, and the copy that arrived there when the desk follows that group.
  const forwards = await prisma.groupForward.findMany({
    where: { sourceChat: message.chat, sourceWaId: message.waId },
    orderBy: { createdAt: 'asc' },
  });
  const copies = await prisma.groupMessage.findMany({
    where: {
      OR: forwards
        .filter((forward) => forward.targetWaId)
        .map((forward) => ({ chat: forward.targetChat, waId: forward.targetWaId! })),
    },
    select: { id: true, chat: true, waId: true },
  });

  const [deal, request] = await Promise.all([
    prisma.transaction.findFirst({
      where: {
        OR: [
          { announcedChat: message.chat, announcedMessageId: message.waId },
          { copyChat: message.chat, copyMessageId: message.waId },
        ],
      },
      select: {
        id: true,
        reference: true,
        status: true,
        transferConfirmedAt: true,
        transferConfirmedBy: { select: { fullNameAr: true } },
        createdBy: { select: { fullNameAr: true } },
      },
    }),
    prisma.bankRequest.findUnique({
      where: { chat_waId: { chat: message.chat, waId: message.waId } },
      select: { id: true, status: true, auto: true, addedByName: true, sentAt: true, sentByName: true, createdAt: true },
    }),
  ]);
  const channels = await transferChannels();

  const suggested =
    !message.fromMe && !deal && (!request || request.status === 'DISMISSED')
      ? (() => {
          const read = readTransferRequest(message.text, channels);
          return read ? { ...read, amount: read.amount.toString() } : null;
        })()
      : null;

  const held = await heldBy(message);
  return {
    message: point(message),
    suggested,
    origins,
    held: held ? { group: held.group, by: held.by, at: held.at } : null,
    forwards: forwards.map((forward) => ({
      group: forward.targetName ?? nameOf(forward.targetChat),
      auto: forward.auto,
      by: forward.byName,
      at: forward.createdAt,
      copyId:
        copies.find((copy) => copy.chat === forward.targetChat && copy.waId === forward.targetWaId)?.id ?? null,
      delivered: Boolean(forward.targetWaId),
    })),
    deal: deal
      ? {
          id: deal.id,
          reference: deal.reference,
          status: deal.status,
          by: deal.createdBy?.fullNameAr ?? null,
          sentAt: deal.transferConfirmedAt,
          sentBy: deal.transferConfirmedBy?.fullNameAr ?? null,
        }
      : null,
    request,
  };
}

/** A kept file, to the desk. */
export async function media(id: string, actor: Actor) {
  requireDesk(actor);
  const row = await prisma.chatImage.findUnique({ where: { id } });
  /*
   * Only the desk's files: a group message's, or a transfer's receipt — given
   * at the desk, or answered in a group. The inbox's own files are not the desk's.
   */
  const owned = row
    ? (
        await Promise.all([
          prisma.groupMessage.count({ where: { mediaId: id } }),
          prisma.transferReceipt.count({ where: { imageId: id } }),
          prisma.groupReply.count({ where: { mediaId: id } }),
          prisma.bankRequest.count({ where: { receiptId: id } }),
          prisma.tiktokWithdrawal.count({ where: { receiptId: id } }),
          // A photo answering a transfer that was not taken: shown under it to be looked at.
          prisma.receiptRejection.count({ where: { mediaId: id } }),
        ])
      ).some((count) => count > 0)
    : false;
  if (!row || !owned) throw errors.notFound('ChatImage', id);
  return row;
}

// ---------------------------------------------------------------------------
// Passing a message on by hand
// ---------------------------------------------------------------------------

/**
 * Where a transfer's message was passed on already, as the desk counts it: by
 * hand from the desk, by a ❤️, found forwarded on WhatsApp, or by a rule to a
 * group that carries transfers out. The latest; null when it waits.
 */
export async function heldBy(message: { chat: string; waId: string }) {
  const executors = await executorGroups();
  const forward = await prisma.groupForward.findFirst({
    where: {
      sourceChat: message.chat,
      sourceWaId: message.waId,
      OR: [{ auto: false }, { targetChat: { in: executors.map((group) => group.id) } }],
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!forward) return null;
  /*
   * Paid in part since: a receipt came after that forward, so what is left is
   * passed on again — to the same group or another. Only the forward with
   * nothing back from it holds the transfer.
   */
  const { transferOf } = await import('./group-marks.service');
  const found = await transferOf({ chat: message.chat, waId: message.waId }).catch(() => null);
  if (found) {
    const since = { gt: forward.createdAt };
    const later =
      found.kind === 'deal'
        ? await prisma.transactionProof.count({ where: { transactionId: found.id, kind: 'TRANSFER', createdAt: since } })
        : await prisma.transferReceipt.count({ where: { kind: found.kind, refId: found.id, createdAt: since } });
    if (later > 0) return null;
  }
  const name = forward.targetName ?? (await watched()).find((group) => group.id === forward.targetChat)?.name ?? forward.targetChat;
  return { group: name, by: forward.byName ?? null, at: forward.createdAt };
}

/** The messages being passed on this moment: a second press, or a second desk, waits on none. */
const forwarding = new Set<string>();

/**
 * A transfer's message passed on from the desk to the one group that carries it
 * out, by the bot, with its words as the person left them and its photo when it
 * had one.
 *
 * One group, once: a transfer passed on to two groups is sent twice. A second
 * group, or the same message again — from another desk, or a second press —
 * is refused, saying where it went and by whom; to send it elsewhere the
 * forward is taken back first.
 */
export async function forwardByHand(
  messageId: string,
  input: { targets: WatchedGroup[]; text: string; withPhoto?: boolean },
  actor: Actor & { name: string },
) {
  requireDesk(actor);
  const message = await prisma.groupMessage.findUnique({ where: { id: messageId } });
  if (!message) throw errors.notFound('GroupMessage', messageId);
  const targets = input.targets.filter((target) => target.id.endsWith('@g.us') && target.id !== message.chat);
  if (targets.length === 0) {
    throw errors.validation([{ path: 'targets', message: 'Choose a group' }]);
  }
  if (targets.length > 1) {
    throw errors.precondition('A transfer goes to one group', 'errors.forwardOneGroup');
  }
  const key = `${message.chat}|${message.waId}`;
  if (forwarding.has(key)) {
    throw errors.conflict('It is being passed on this moment', 'errors.forwardBusy');
  }
  forwarding.add(key);
  try {
    const held = await heldBy(message);
    if (held) {
      throw errors.conflict(`Passed on already to ${held.group}`, 'errors.alreadyForwarded', {
        group: held.group,
        by: held.by ?? '—',
      });
    }
    // Handed to a teller's e-wallet: it is sent from there, not passed on as well.
    const { transferOf } = await import('./group-marks.service');
    const found = await transferOf({ chat: message.chat, waId: message.waId }).catch(() => null);
    if (found) {
      const wallet = await prisma.ewalletAssignment.findFirst({
        where: { kind: found.kind, refId: found.id, status: { in: ['ASSIGNED', 'DONE'] } },
        select: { id: true },
      });
      if (wallet) throw errors.conflict('Handed to a wallet', 'errors.forwardWallet');
    }
    return await passOn(message, targets, input, actor);
  } finally {
    forwarding.delete(key);
  }
}

/**
 * A moment for WhatsApp to come back before a send by hand is refused: right
 * after a restart, or WhatsApp's own brief drop, the numbers reconnect within
 * seconds. Only the desk's own forward waits; the bot's work is left as it is.
 */
async function linkedWithin(ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (!isLinked()) {
    if (Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return true;
}

async function passOn(
  message: NonNullable<Awaited<ReturnType<typeof prisma.groupMessage.findUnique>>>,
  targets: WatchedGroup[],
  input: { text: string; withPhoto?: boolean },
  actor: Actor & { name: string },
) {
  const text = input.text.trim().slice(0, 4000);
  const photo =
    input.withPhoto !== false && message.mediaId && message.mediaKind === 'image'
      ? await prisma.chatImage.findUnique({ where: { id: message.mediaId } })
      : null;
  if (!text && !photo) throw errors.validation([{ path: 'text', message: 'Nothing to send' }]);

  if (!(await linkedWithin(20_000))) {
    throw errors.precondition('WhatsApp is not linked', 'errors.whatsappNotLinked');
  }
  const done: string[] = [];
  for (const target of targets) {
    try {
      const sent = photo
        ? await sendPassedOnImage(target.id, Buffer.from(photo.data), photo.mimeType, text)
        : await sendPassedOn(target.id, text);
      await recordForward({
        sourceChat: message.chat,
        sourceWaId: message.waId,
        targetChat: target.id,
        targetName: target.name,
        targetWaId: sent?.key?.id ?? null,
        auto: false,
        byUserId: actor.id,
        byName: actor.name,
      });
      done.push(target.name || target.id);
    } catch (error) {
      log.warn('Could not pass a group message on by hand', { error });
    }
  }
  if (done.length === 0) {
    throw errors.precondition('WhatsApp did not take the message', 'errors.inboxSendFailed');
  }
  // Marked in its own group as passed on, as a person would mark it: a red heart — unless the office turned it off there.
  const { sentReply } = await import('./sent-reply.service');
  const { markFor } = await import('./sent-reply');
  const heart = markFor(await sentReply(), 'forwarded', message.chat);
  if (heart) {
    await reactOn(message.chat, { id: message.waId, fromMe: message.fromMe, author: message.senderJid }, heart).catch(
      (error) => log.warn('Could not mark a forwarded message with a heart', { error }),
    );
  }
  log.info('A group message was passed on by hand', { count: done.length });
  return { sent: done };
}

/**
 * A transfer's forward taken back: it waits again, as though it had never been
 * passed on. Every forward the desk counts goes — by hand from the desk, by a
 * ❤️, found forwarded on WhatsApp, or by a rule to a group that carries
 * transfers out — and, when asked, the copies the office's number wrote there
 * are deleted for everyone. A copy a person forwarded from their own phone is
 * theirs; it cannot be deleted from here.
 */
export async function unforward(messageId: string, deleteCopies: boolean, actor: Actor & { name: string }) {
  requireDesk(actor);
  const message = await prisma.groupMessage.findUnique({ where: { id: messageId } });
  if (!message) throw errors.notFound('GroupMessage', messageId);
  const executors = await executorGroups();
  const forwards = await prisma.groupForward.findMany({
    where: {
      sourceChat: message.chat,
      sourceWaId: message.waId,
      OR: [{ auto: false }, { targetChat: { in: executors.map((group) => group.id) } }],
    },
  });
  let deleted = 0;
  if (deleteCopies) {
    for (const entry of forwards) {
      // The office's own copies: sent by the desk, or by a rule. Not a reaction, nor a person's forward.
      const ours = Boolean(entry.targetWaId) && !entry.reactor && (entry.auto || Boolean(entry.byUserId));
      if (!ours) continue;
      try {
        await deleteSent(entry.targetChat, entry.targetWaId!);
        deleted += 1;
      } catch (error) {
        log.warn('Could not delete a forwarded copy', { error });
      }
    }
  }
  await prisma.groupForward.deleteMany({ where: { id: { in: forwards.map((entry) => entry.id) } } });
  // The heart taken off with it: it waits again.
  await reactOn(message.chat, { id: message.waId, fromMe: message.fromMe, author: message.senderJid }, '').catch(
    (error) => log.warn('Could not take a forwarded message’s heart off', { error }),
  );
  log.info('A forward was taken back', { forwards: forwards.length, deleted });
  return { removed: forwards.length, deleted };
}

/** What the bot writes under a forwarded transfer to ask after it. */
export const INQUIRY = '❓ استعلام: هل تم تنفيذ هذا التحويل؟';

/**
 * One copy of a transfer asked after, in the group it was passed on to: the
 * bot answers the copy and marks it ❓, and the forward keeps when and by whom.
 */
export async function askForward(
  entry: { id: string; targetChat: string; targetWaId: string | null; auto: boolean; byUserId: string | null; reactor: string | null },
  name: string,
  asked?: string | null,
): Promise<void> {
  // The office's words for it, unless these were written for this one.
  const reply = await (await import('./sent-reply.service')).sentReply();
  const text = asked?.trim() || reply.inquiry || INQUIRY;
  const chat = entry.targetChat;
  // The mark asked with, as the office set it for this group; none when turned off there.
  const asking = (await import('./sent-reply')).markFor(reply, 'inquired', chat);
  const waId = entry.targetWaId;
  if (!waId) throw errors.precondition('It was not passed on to any group', 'errors.notForwarded');
  // The office's own copy is answered as its own; one a person forwarded, quoting them.
  const copy = await prisma.groupMessage.findUnique({ where: { chat_waId: { chat, waId } } });
  const ours = copy ? copy.fromMe : Boolean(entry.auto || entry.byUserId) && !entry.reactor;
  if (ours) {
    await replyToSent(chat, waId, text);
    if (asking) await reactOn(chat, { id: waId, fromMe: true, author: null }, asking).catch(() => undefined);
  } else {
    await answerInGroup(chat, { id: waId, author: copy?.senderJid ?? null, text: copy?.text ?? '' }, { text }, asking ?? undefined);
  }
  await prisma.groupForward.update({ where: { id: entry.id }, data: { inquiredAt: new Date(), inquiredBy: name } });
}

/**
 * A forwarded transfer asked after: in each group it was passed on to, the bot
 * answers its copy there — "is it done?" — and marks the copy ❓, so whoever
 * carries it out sees it. The desk keeps when, and by whom.
 */
export async function inquire(messageId: string, actor: Actor & { name: string }, words?: string | null) {
  requireDesk(actor);
  const text = words?.trim().slice(0, 1000) || (await (await import('./sent-reply.service')).sentReply()).inquiry || INQUIRY;
  const message = await prisma.groupMessage.findUnique({ where: { id: messageId } });
  if (!message) throw errors.notFound('GroupMessage', messageId);
  const forwards = await prisma.groupForward.findMany({
    where: { sourceChat: message.chat, sourceWaId: message.waId, targetWaId: { not: null } },
    orderBy: { createdAt: 'desc' },
  });
  // The latest copy in each group it went to.
  const latest = forwards.filter((entry, index) => forwards.findIndex((other) => other.targetChat === entry.targetChat) === index);
  if (latest.length === 0) throw errors.precondition('It was not passed on to any group', 'errors.notForwarded');

  const name =
    (await prisma.user.findUnique({ where: { id: actor.id }, select: { fullNameAr: true } }))?.fullNameAr || actor.name;
  const asked: string[] = [];
  for (const entry of latest) {
    try {
      await askForward(entry, name, text);
      asked.push(entry.targetName ?? entry.targetChat);
    } catch (error) {
      log.warn('Could not ask after a forwarded transfer', { error });
    }
  }
  if (asked.length === 0) throw errors.precondition('WhatsApp did not take the message', 'errors.inboxSendFailed');
  log.info('A forwarded transfer was asked after', { groups: asked.length });
  return { asked };
}
