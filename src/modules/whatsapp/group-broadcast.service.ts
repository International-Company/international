import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors, isAppError } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import * as audit from '@/modules/audit/audit.service';
import * as settings from '@/modules/settings/settings.service';
import { readyImage } from './chat-images';
import { parseRoutes } from './group-routes';
import { customerSheet } from './private-bot.service';
import { mentionedIn, quotedStanzaId } from './wa-quote';
import * as whatsapp from './whatsapp.service';
import {
  composeBulletin,
  composePriceAnswer,
  MAX_BROADCAST_TEXT,
  priceAsked,
  type BroadcastKind,
  type GroupCategory,
} from './group-broadcast';

const log = createLogger('whatsapp:broadcast');

/**
 * A message to many groups with one press, from the tellers' supervisor.
 *
 * Sent one group after another with a gap of some seconds, a little longer or
 * shorter each time, never all at once: a number writing the same words to
 * many groups in a moment is what WhatsApp bans. Three failures in a row stop
 * it by itself, so a refused number is not pressed on. Each group's outcome is
 * kept, and only the failed are sent again when asked.
 */

interface Actor {
  id: string;
  name: string;
}

export interface BroadcastGroup {
  chat: string;
  name: string;
  size: number;
  category: GroupCategory;
  /** A customer's own group: whose. */
  customer: { code: string; name: string } | null;
}

/** Every group of the office's numbers, each with the kind of group the office knows it as. */
export async function broadcastGroups(): Promise<BroadcastGroup[]> {
  const [all, routes, links, dealRoutes, mainGroup] = await Promise.all([
    whatsapp.groups(),
    prisma.remittanceRoute.findMany({ select: { groupChat: true } }),
    prisma.customerGroup.findMany({
      orderBy: { createdAt: 'asc' },
      select: { chat: true, customer: { select: { code: true, fullNameAr: true } } },
    }),
    settings.getString('whatsapp.groupRoutes').then(parseRoutes).catch(() => ({})),
    settings.getString('whatsapp.groupId').catch(() => ''),
  ]);
  const agents = new Set(routes.map((route) => route.groupChat));
  const office = new Set(
    [...Object.values(dealRoutes).map((route) => route?.id), mainGroup.trim()].filter(
      (id): id is string => Boolean(id),
    ),
  );
  const customers = new Map<string, { code: string; name: string }>();
  for (const link of links) {
    if (!customers.has(link.chat)) customers.set(link.chat, { code: link.customer.code, name: link.customer.fullNameAr });
  }
  return all.map((group) => ({
    chat: group.id,
    name: group.name,
    size: group.size,
    category: customers.has(group.id)
      ? 'CUSTOMERS'
      : agents.has(group.id)
        ? 'AGENTS'
        : office.has(group.id)
          ? 'OFFICE'
          : 'OTHER',
    customer: customers.get(group.id) ?? null,
  }));
}

/** Today's prices as the message for the groups, as the customer may see them. */
export async function priceBulletin(): Promise<string | null> {
  const [sheet, office] = await Promise.all([
    customerSheet(),
    settings.getString('company.name.ar').catch(() => ''),
  ]);
  return composeBulletin(sheet, office, new Date());
}

/** What the screen needs besides the groups: the switches and the limits. */
export async function broadcastSettings() {
  const [enabled, gapSeconds, maxGroups, priceReplies] = await Promise.all([
    settings.getBoolean('broadcast.enabled'),
    settings.getNumber('broadcast.gapSeconds'),
    settings.getNumber('broadcast.maxGroups'),
    settings.getBoolean('broadcast.priceReplies'),
  ]);
  return { enabled, gapSeconds, maxGroups, priceReplies, linked: whatsapp.isLinked() };
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/** Broadcasts being sent in this process: one loop each, never two. */
const running = new Set<string>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A failure as a short word the screen can show: never the customer's details. */
function failureOf(error: unknown): string {
  if (isAppError(error) && error.messageKey) return error.messageKey;
  const text = error instanceof Error ? error.message : String(error);
  if (/forbidden|not-authorized|403/i.test(text)) return 'errors.broadcastRefused';
  if (/item-not-found|404|not a participant/i.test(text)) return 'errors.broadcastNotMember';
  if (/timed? ?out/i.test(text)) return 'errors.broadcastTimeout';
  return 'errors.broadcastFailed';
}

async function finish(id: string, status: 'DONE' | 'STOPPED', stopReason: string | null = null) {
  await prisma.groupBroadcast.updateMany({
    where: { id, status: 'SENDING' },
    data: { status, stopReason, finishedAt: new Date() },
  });
}

/** Sends to the groups still waiting, one by one, until none is left or it is stopped. */
async function run(id: string): Promise<void> {
  let failedInRow = 0;
  for (;;) {
    const broadcast = await prisma.groupBroadcast.findUnique({
      where: { id },
      select: { status: true, text: true, imageData: true, imageMime: true },
    });
    if (!broadcast || broadcast.status !== 'SENDING') return;
    const next = await prisma.groupBroadcastTarget.findFirst({
      where: { broadcastId: id, status: 'PENDING' },
      orderBy: { position: 'asc' },
      select: { id: true, chat: true },
    });
    if (!next) {
      await finish(id, 'DONE');
      log.info('A message to the groups was sent', { id });
      return;
    }
    if (!whatsapp.isLinked()) {
      await finish(id, 'STOPPED', 'NOT_LINKED');
      return;
    }
    try {
      const sent = broadcast.imageData
        ? await whatsapp.sendImage(
            next.chat,
            Buffer.from(broadcast.imageData),
            broadcast.text,
            undefined,
            broadcast.imageMime ?? 'image/jpeg',
          )
        : await whatsapp.sendText(next.chat, broadcast.text);
      await prisma.groupBroadcastTarget.update({
        where: { id: next.id },
        data: { status: 'SENT', waId: sent?.key.id ?? null, sentAt: new Date(), error: null },
      });
      failedInRow = 0;
    } catch (error) {
      log.warn('A group did not take the message', { id, error });
      await prisma.groupBroadcastTarget.update({
        where: { id: next.id },
        data: { status: 'FAILED', error: failureOf(error) },
      });
      failedInRow += 1;
      // A number refusing again and again is not pressed on: it may be restricted.
      if (failedInRow >= 3) {
        await finish(id, 'STOPPED', 'FAILURES');
        return;
      }
    }
    const gap = await settings.getNumber('broadcast.gapSeconds').catch(() => 8);
    // A little longer or shorter each time, so the pace is not a machine's.
    await sleep(Math.max(3, gap) * 1000 + Math.floor(Math.random() * 4000) - 1500);
  }
}

function kick(id: string): void {
  if (running.has(id)) return;
  running.add(id);
  void run(id)
    .catch((error) => log.error('Sending a message to the groups stopped', { id, error }))
    .finally(() => running.delete(id));
}

export interface BroadcastInput {
  kind: BroadcastKind;
  text: string;
  /** A photo, as a data URI. */
  photo?: string;
  chats: string[];
}

/** Starts a message to the groups chosen, and returns at once; the groups are sent to one by one after. */
export async function startBroadcast(input: BroadcastInput, actor: Actor): Promise<{ id: string }> {
  if (!(await settings.getBoolean('broadcast.enabled'))) {
    throw errors.precondition('Messages to groups are off', 'errors.broadcastOff');
  }
  const text = input.text.trim().slice(0, MAX_BROADCAST_TEXT);
  const image = input.photo ? readyImage(input.photo) : null;
  if (!text && !image) throw errors.validation([{ path: 'text', message: 'Write the message' }]);
  const chats = [...new Set(input.chats)];
  if (chats.length === 0) throw errors.precondition('No group chosen', 'errors.broadcastNoGroups');
  const max = await settings.getNumber('broadcast.maxGroups');
  if (chats.length > max) {
    throw errors.precondition('Too many groups', 'errors.broadcastTooMany', { max });
  }
  if (!whatsapp.isLinked()) throw errors.precondition('WhatsApp is not linked', 'errors.whatsappNotLinked');
  const busy = await prisma.groupBroadcast.findFirst({ where: { status: 'SENDING' }, select: { id: true } });
  if (busy) throw errors.precondition('A message is still being sent', 'errors.broadcastBusy');

  // Only groups the office's numbers are in today: an address typed or kept from before is not sent to.
  const known = new Map((await broadcastGroups()).map((group) => [group.chat, group]));
  const unknown = chats.filter((chat) => !known.has(chat));
  if (unknown.length > 0) {
    throw errors.precondition('A group is not one of the number’s', 'errors.broadcastUnknownGroup', {
      count: unknown.length,
    });
  }

  const created = await prisma.groupBroadcast.create({
    data: {
      kind: input.kind,
      text,
      imageData: image ? new Uint8Array(image.bytes) : null,
      imageMime: image?.mimeType ?? null,
      createdById: actor.id,
      createdByName: actor.name,
      targets: {
        create: chats.map((chat, position) => ({
          chat,
          position,
          name: known.get(chat)!.name.slice(0, 120),
          category: known.get(chat)!.category,
        })),
      },
    },
    select: { id: true },
  });
  await audit.record({
    action: 'CREATE',
    module: 'whatsapp',
    entityType: 'GroupBroadcast',
    entityId: created.id,
    summaryEn: `Sent a ${input.kind === 'PRICES' ? 'price list' : 'notice'} to ${chats.length} WhatsApp groups`,
    summaryAr: `إرسال ${input.kind === 'PRICES' ? 'نشرة أسعار' : 'إعلان'} إلى ${chats.length} مجموعة واتساب`,
    actor,
  });
  kick(created.id);
  return created;
}

/** Stops a message being sent: the groups not reached yet stay waiting, to be sent again or not. */
export async function stopBroadcast(id: string, actor: Actor) {
  const row = await prisma.groupBroadcast.findUnique({ where: { id }, select: { status: true } });
  if (!row) throw errors.notFound('GroupBroadcast', id);
  if (row.status !== 'SENDING') return broadcastDetail(id);
  await finish(id, 'STOPPED', 'BY_PERSON');
  await audit.record({
    action: 'UPDATE',
    module: 'whatsapp',
    entityType: 'GroupBroadcast',
    entityId: id,
    summaryEn: 'Stopped a message to the groups',
    summaryAr: 'إيقاف إرسال رسالة للمجموعات',
    actor,
  });
  return broadcastDetail(id);
}

/** Sends again to the groups it failed in, and to those it had not reached when it stopped. */
export async function resumeBroadcast(id: string, actor: Actor) {
  const row = await prisma.groupBroadcast.findUnique({ where: { id }, select: { status: true } });
  if (!row) throw errors.notFound('GroupBroadcast', id);
  if (row.status === 'SENDING') return broadcastDetail(id);
  if (!whatsapp.isLinked()) throw errors.precondition('WhatsApp is not linked', 'errors.whatsappNotLinked');
  const busy = await prisma.groupBroadcast.findFirst({ where: { status: 'SENDING' }, select: { id: true } });
  if (busy) throw errors.precondition('A message is still being sent', 'errors.broadcastBusy');
  const failed = await prisma.groupBroadcastTarget.updateMany({
    where: { broadcastId: id, status: 'FAILED' },
    data: { status: 'PENDING', error: null },
  });
  const waiting = await prisma.groupBroadcastTarget.count({ where: { broadcastId: id, status: 'PENDING' } });
  if (waiting === 0) return broadcastDetail(id);
  await prisma.groupBroadcast.update({
    where: { id },
    data: { status: 'SENDING', stopReason: null, finishedAt: null },
  });
  await audit.record({
    action: 'UPDATE',
    module: 'whatsapp',
    entityType: 'GroupBroadcast',
    entityId: id,
    summaryEn: `Sent a message again to ${waiting} groups (${failed.count} had failed)`,
    summaryAr: `إعادة إرسال رسالة إلى ${waiting} مجموعة (${failed.count} منها فشلت)`,
    actor,
  });
  kick(id);
  return broadcastDetail(id);
}

/** A message and each of its groups, as far as it got. */
export async function broadcastDetail(id: string) {
  const row = await prisma.groupBroadcast.findUnique({
    where: { id },
    select: {
      id: true,
      kind: true,
      text: true,
      imageMime: true,
      status: true,
      stopReason: true,
      createdByName: true,
      createdAt: true,
      finishedAt: true,
      targets: {
        orderBy: { position: 'asc' },
        select: { id: true, chat: true, name: true, category: true, status: true, error: true, sentAt: true },
      },
    },
  });
  if (!row) throw errors.notFound('GroupBroadcast', id);
  const { imageMime, targets, ...rest } = row;
  const count = (status: string) => targets.filter((target) => target.status === status).length;
  return {
    ...rest,
    hasImage: imageMime !== null,
    targets,
    total: targets.length,
    sent: count('SENT'),
    failed: count('FAILED'),
    pending: count('PENDING'),
  };
}

/** The last messages sent, the newest first, each with how many groups it reached. */
export async function recentBroadcasts(take = 20) {
  const rows = await prisma.groupBroadcast.findMany({
    orderBy: { createdAt: 'desc' },
    take,
    select: {
      id: true,
      kind: true,
      text: true,
      imageMime: true,
      status: true,
      stopReason: true,
      createdByName: true,
      createdAt: true,
      finishedAt: true,
    },
  });
  const counts = rows.length
    ? await prisma.groupBroadcastTarget.groupBy({
        by: ['broadcastId', 'status'],
        where: { broadcastId: { in: rows.map((row) => row.id) } },
        _count: { _all: true },
      })
    : [];
  const countOf = (id: string, status: string) =>
    counts.find((entry) => entry.broadcastId === id && entry.status === status)?._count._all ?? 0;
  return rows.map(({ imageMime, ...row }) => ({
    ...row,
    text: row.text.slice(0, 160),
    hasImage: imageMime !== null,
    sent: countOf(row.id, 'SENT'),
    failed: countOf(row.id, 'FAILED'),
    pending: countOf(row.id, 'PENDING'),
  }));
}

/** The photo sent with a message, to show beside it. */
export async function broadcastImage(id: string) {
  const row = await prisma.groupBroadcast.findUnique({ where: { id }, select: { imageData: true, imageMime: true } });
  if (!row?.imageData || !row.imageMime) throw errors.notFound('GroupBroadcast', id);
  return { bytes: Buffer.from(row.imageData), mimeType: row.imageMime };
}

/** Messages the server was sending when it restarted: taken up again once WhatsApp is back. */
export function resumeBroadcasts(): void {
  setTimeout(() => {
    void prisma.groupBroadcast
      .findMany({ where: { status: 'SENDING' }, select: { id: true } })
      .then((rows) => rows.forEach((row) => kick(row.id)))
      .catch((error) => log.warn('Could not take up messages to the groups', { error }));
  }, 90_000);
}

// ---------------------------------------------------------------------------
// Saved lists and notices
// ---------------------------------------------------------------------------

const parseChats = (value: string): string[] => {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((chat): chat is string => typeof chat === 'string') : [];
  } catch {
    return [];
  }
};

export async function savedLists() {
  const rows = await prisma.groupBroadcastList.findMany({ orderBy: { name: 'asc' } });
  return rows.map((row) => ({ id: row.id, name: row.name, chats: parseChats(row.chats) }));
}

/** Saves the groups chosen under a name; the same name again replaces what it held. */
export async function saveList(name: string, chats: string[], actor: Actor) {
  const clean = name.trim().slice(0, 60);
  const unique = [...new Set(chats.filter((chat) => chat.endsWith('@g.us')))];
  if (!clean || unique.length === 0) throw errors.validation([{ path: 'name', message: 'Name the list' }]);
  const existing = await prisma.groupBroadcastList.findFirst({ where: { name: clean }, select: { id: true } });
  const row = existing
    ? await prisma.groupBroadcastList.update({ where: { id: existing.id }, data: { chats: JSON.stringify(unique) } })
    : await prisma.groupBroadcastList.create({
        data: { name: clean, chats: JSON.stringify(unique), createdById: actor.id },
      });
  return { id: row.id, name: row.name, chats: unique };
}

export async function deleteList(id: string) {
  await prisma.groupBroadcastList.deleteMany({ where: { id } });
  return { deleted: true };
}

export async function templates() {
  return prisma.groupBroadcastTemplate.findMany({
    orderBy: { createdAt: 'asc' },
    select: { id: true, title: true, text: true },
  });
}

export async function saveTemplate(title: string, text: string, actor: Actor) {
  const name = title.trim().slice(0, 60);
  const words = text.trim().slice(0, MAX_BROADCAST_TEXT);
  if (!name || !words) throw errors.validation([{ path: 'title', message: 'Name the notice' }]);
  // The same name again replaces its words, not a second notice beside it.
  const existing = await prisma.groupBroadcastTemplate.findFirst({ where: { title: name }, select: { id: true } });
  if (existing) {
    return prisma.groupBroadcastTemplate.update({
      where: { id: existing.id },
      data: { text: words },
      select: { id: true, title: true, text: true },
    });
  }
  return prisma.groupBroadcastTemplate.create({
    data: { title: name, text: words, createdById: actor.id },
    select: { id: true, title: true, text: true },
  });
}

export async function deleteTemplate(id: string) {
  await prisma.groupBroadcastTemplate.deleteMany({ where: { id } });
  return { deleted: true };
}

// ---------------------------------------------------------------------------
// A price asked in a group
// ---------------------------------------------------------------------------

/** When the bot answered a price in each group, for the hourly limit. */
const answeredAt = new Map<string, number[]>();
const HOUR = 60 * 60_000;

/** Whether one more answer fits in this group's hour; counts it when it does. */
function withinHour(chat: string, perHour: number, now: number): boolean {
  const recent = (answeredAt.get(chat) ?? []).filter((at) => now - at < HOUR);
  if (recent.length >= perHour) {
    answeredAt.set(chat, recent);
    return false;
  }
  answeredAt.set(chat, [...recent, now]);
  return true;
}

let registered = false;

/**
 * A price asked in a group — under one of the office's messages to the groups,
 * or naming the office's number — answered at once with today's price, as a
 * reply to the question. Only what the system holds and the customer may see;
 * a question it has no price for, and anything else, is left for the staff.
 * Off until the manager turns it on.
 */
export function registerGroupPriceReplies(): void {
  if (registered) return;
  registered = true;
  whatsapp.onIncomingText(async (incoming) => {
    // The private number hears the same groups as the main one: answered once.
    if (incoming.account === 'private' || !incoming.chat.endsWith('@g.us')) return;
    if (incoming.message.key.fromMe || !incoming.message.key.id) return;
    const text = incoming.text.trim();
    if (!text) return;
    const asked = priceAsked(text);
    if (!asked) return;
    if (!(await settings.getBoolean('broadcast.priceReplies').catch(() => false))) return;

    const quoted = quotedStanzaId(incoming.message);
    const underOurs = quoted
      ? await prisma.groupBroadcastTarget.findFirst({
          where: { waId: quoted, chat: incoming.chat, status: 'SENT' },
          select: { id: true },
        })
      : null;
    if (!underOurs && !whatsapp.mentionsOwnNumber(mentionedIn(incoming.message))) return;

    const perHour = await settings.getNumber('broadcast.priceRepliesPerHour').catch(() => 6);
    if (!withinHour(incoming.chat, perHour, Date.now())) return;

    try {
      const [sheet, office] = await Promise.all([
        customerSheet(),
        settings.getString('company.name.ar').catch(() => ''),
      ]);
      const words = composePriceAnswer(sheet, asked, office, new Date());
      if (!words) return;
      await whatsapp.answerInGroup(
        incoming.chat,
        { id: incoming.message.key.id, author: incoming.message.key.participant ?? null, text },
        { text: words },
      );
      log.info('A price asked in a group was answered', { asked });
    } catch (error) {
      log.warn('Could not answer a price asked in a group', { error });
    }
  });
}
