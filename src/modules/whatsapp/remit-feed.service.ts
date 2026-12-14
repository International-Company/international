import 'server-only';
import { prisma } from '@/core/db/prisma';
import { shownTo, type Reader } from './hidden-chats';

/**
 * The agents' groups the remittances go to, live: every message in them as the
 * tellers' numbers kept it, each tied to the remittance it is about — the
 * notice's photo sent there, or an answer quoting it — with what the AI read in
 * the agent's answer. As the bank desk follows its groups.
 */

type Viewer = { id: string; all: boolean; reader: Reader };

/** The agents' groups of the remittance routes that a number follows, with how many remittances wait in each. */
export async function feedGroups(viewer: Viewer) {
  const routes = await prisma.remittanceRoute.findMany({ select: { groupChat: true, groupName: true, country: true } });
  const named = new Map<string, { id: string; name: string; countries: string[] }>();
  for (const route of routes) {
    const entry = named.get(route.groupChat) ?? { id: route.groupChat, name: route.groupName ?? route.groupChat, countries: [] };
    if (!entry.countries.includes(route.country)) entry.countries.push(route.country);
    named.set(route.groupChat, entry);
  }
  const ids = [...named.keys()];
  if (ids.length === 0) return [];
  const [followed, waiting, today] = await Promise.all([
    prisma.tellerChat.findMany({ where: { chat: { in: ids }, ...(viewer.all ? {} : { ownerId: viewer.id, ...shownTo(viewer.reader) }) }, select: { chat: true, lastMessageAt: true } }),
    prisma.remittanceNotice.groupBy({
      by: ['agentChat'],
      where: { agentChat: { in: ids }, status: 'CHECKING', ...(viewer.all ? {} : { ownerId: viewer.id }) },
      _count: { _all: true },
    }),
    prisma.remittanceNotice.groupBy({
      by: ['agentChat'],
      where: { agentChat: { in: ids }, sentAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) }, ...(viewer.all ? {} : { ownerId: viewer.id }) },
      _count: { _all: true },
    }),
  ]);
  const last = new Map<string, Date>();
  for (const chat of followed) {
    if (!last.has(chat.chat) || chat.lastMessageAt > last.get(chat.chat)!) last.set(chat.chat, chat.lastMessageAt);
  }
  return [...named.values()]
    .filter((group) => last.has(group.id))
    .map((group) => ({
      ...group,
      waiting: waiting.find((entry) => entry.agentChat === group.id)?._count._all ?? 0,
      today: today.find((entry) => entry.agentChat === group.id)?._count._all ?? 0,
      lastAt: last.get(group.id)!,
    }))
    // The busiest first: what waits there, then what was sent there today.
    .sort((a, b) => b.waiting - a.waiting || b.today - a.today || b.lastAt.getTime() - a.lastAt.getTime());
}

/** One group's talk in the days asked, oldest first, each message tied to its remittance and read. */
export async function feedMessages(viewer: Viewer, chat: string, range: { from: Date; to: Date }) {
  const chats = await prisma.tellerChat.findMany({
    where: { chat, ...(viewer.all ? {} : { ownerId: viewer.id, ...shownTo(viewer.reader) }) },
    select: { id: true, ownerId: true },
  });
  if (chats.length === 0) return [];
  const rows = (
    await prisma.tellerChatMessage.findMany({
      where: { chatId: { in: chats.map((entry) => entry.id) }, createdAt: { gte: range.from, lte: range.to } },
      orderBy: { createdAt: 'desc' },
      take: 400,
      select: { id: true, fromMe: true, authorName: true, text: true, imageId: true, mediaKind: true, quotedId: true, createdAt: true, deletedAt: true },
    })
  ).reverse();
  const ids = rows.map((row) => row.id);
  const [notices, readings] = await Promise.all([
    prisma.remittanceNotice.findMany({
      where: { agentChat: chat, ownerId: { in: chats.map((entry) => entry.ownerId) }, sentMessageId: { in: ids } },
      select: { id: true, sentMessageId: true, customerName: true, customerPhone: true, amount: true, currency: true, network: true, status: true, transactionId: true, country: true },
    }),
    prisma.agentReplyReading.findMany({ where: { messageId: { in: ids } } }),
  ]);
  const readingOf = new Map(readings.map((entry) => [entry.messageId, entry]));
  // Named by a reading but sent before the days shown: found too.
  const named = readings.map((entry) => entry.noticeId).filter((id): id is string => Boolean(id) && !notices.some((notice) => notice.id === id));
  const more = named.length
    ? await prisma.remittanceNotice.findMany({
        where: { id: { in: named } },
        select: { id: true, sentMessageId: true, customerName: true, customerPhone: true, amount: true, currency: true, network: true, status: true, transactionId: true, country: true },
      })
    : [];
  const all = [...notices, ...more];
  const shape = (notice: (typeof all)[number]) => ({
    id: notice.id,
    customer: notice.customerName ?? (notice.customerPhone ? `+${notice.customerPhone}` : null),
    amount: notice.amount?.toString() ?? null,
    currency: notice.currency,
    network: notice.network,
    country: notice.country,
    status: notice.transactionId ? 'PAID' : notice.status,
  });
  return rows.map((row) => {
    const reading = readingOf.get(row.id) ?? null;
    const notice =
      all.find((entry) => entry.sentMessageId === row.id) ??
      (row.quotedId ? all.find((entry) => entry.sentMessageId === row.quotedId) : undefined) ??
      (reading?.noticeId ? all.find((entry) => entry.id === reading.noticeId) : undefined);
    return {
      id: row.id,
      fromMe: row.fromMe,
      author: row.authorName,
      text: row.deletedAt ? '' : row.text,
      deleted: Boolean(row.deletedAt),
      imageId: row.deletedAt ? null : row.imageId,
      mediaKind: row.mediaKind,
      at: row.createdAt,
      /** The notice's own photo, sent here by the office. */
      isNotice: Boolean(notice && notice.sentMessageId === row.id),
      notice: notice ? shape(notice) : null,
      reading: reading
        ? { verdict: reading.verdict, amount: reading.amount?.toString() ?? null, currency: reading.currency, ask: reading.ask, summary: reading.summary }
        : null,
    };
  });
}
