import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { INQUIRY_DESK } from '@/core/security/inquiry';
import * as settings from '@/modules/settings/settings.service';
import { OFFICE_OWNER } from './accounts';
import { customerNames, shownName } from './chat-names';
import { deskFigures, type InboxEvent } from './desk-log';
import { staffWho } from './hidden-chats';

/** How far back a wait that began before the period is looked for. */
const LOOK_BACK = 7 * 24 * 60 * 60 * 1000;
const MAX_LINES = 1500;

const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' });
const dayOf = (at: Date) => DAY.format(at);

/** The inquiries desk's people, those who left among them: their work stays. */
export async function inquiryStaff() {
  const people = await staffWho((may) => may(INQUIRY_DESK) && !may('exchange.remittance.use'), true);
  return people.map((person) => ({ id: person.id, name: person.nameAr || person.nameEn }));
}

export interface LogLine {
  at: Date;
  /** The conversation it was in, when it was in one still kept. */
  chatId: string | null;
  customer: string | null;
  kind: 'REPLY' | 'NOTE' | 'LOGIN' | 'LOGOUT' | 'OTHER' | InboxEvent;
  messages?: number;
  waited?: number | null;
  beforeWork?: boolean;
  late?: boolean;
  text?: string;
}

const EVENTS: readonly string[] = ['DONE', 'PENDING', 'OPEN', 'EDITED', 'DELETED', 'CHECKED', 'CONFIRMED', 'REJECTED', 'GROUP_MADE', 'GROUP_ADDED'];
const eventOf = (metadata: string | null): InboxEvent | null => {
  try {
    const event = (JSON.parse(metadata ?? '') as { event?: unknown }).event;
    return typeof event === 'string' && EVENTS.includes(event) ? (event as InboxEvent) : null;
  } catch {
    return null;
  }
};

/** What one of the inquiries desk did over some days: the figures, and each thing in its time. */
export async function deskLog(userId: string, range: { from: Date; to: Date }) {
  const person = (await inquiryStaff()).find((entry) => entry.id === userId);
  if (!person) throw errors.notFound('User', userId);
  // As it was kept on the message.
  const name = person.name.trim().slice(0, 80);

  const within = { gte: range.from, lt: range.to };
  const [touched, trail, notes, lateMinutes] = await Promise.all([
    prisma.tellerChatMessage.findMany({
      where: {
        fromMe: true,
        // A message kept before the account was written on it is known by the name alone.
        OR: [{ staffId: userId }, { staffId: null, authorName: name }],
        createdAt: within,
        chat: { ownerId: OFFICE_OWNER, NOT: { chat: { endsWith: '@g.us' } } },
      },
      select: { chatId: true },
    }),
    prisma.auditLog.findMany({
      where: { actorId: userId, at: within },
      orderBy: { id: 'asc' },
      select: { at: true, action: true, module: true, entityId: true, summaryAr: true, metadata: true },
    }),
    prisma.inboxChatNote.findMany({ where: { authorId: userId, createdAt: within }, select: { chatKey: true, createdAt: true } }),
    settings.getNumber('inbox.waitAlertMinutes'),
  ]);

  const rows = await prisma.tellerChatMessage.findMany({
    where: {
      chatId: { in: [...new Set(touched.map((row) => row.chatId))] },
      createdAt: { gte: new Date(range.from.getTime() - LOOK_BACK), lt: range.to },
    },
    orderBy: { createdAt: 'asc' },
    select: { chatId: true, fromMe: true, staffId: true, authorName: true, createdAt: true },
  });
  const figures = deskFigures({
    messages: rows.map((row) => ({
      chatId: row.chatId,
      fromMe: row.fromMe,
      mine: row.fromMe && (row.staffId ? row.staffId === userId : row.authorName === name),
      at: row.createdAt,
    })),
    acts: [...trail.map((row) => row.at), ...notes.map((note) => note.createdAt)],
    from: range.from,
    lateAfter: lateMinutes * 60_000,
    dayOf,
  });

  const lines: LogLine[] = figures.replies.map((reply) => ({
    at: reply.at,
    chatId: reply.chatId,
    customer: null,
    kind: 'REPLY',
    messages: reply.messages,
    waited: reply.waited,
    beforeWork: reply.beforeWork,
    late: reply.waited !== null && !reply.beforeWork && reply.waited > lateMinutes * 60_000,
  }));
  for (const note of notes) {
    lines.push({ at: note.createdAt, chatId: note.chatKey.startsWith('teller:') ? note.chatKey.slice(7) : null, customer: null, kind: 'NOTE' });
  }
  let signedIn = 0;
  for (const row of trail) {
    const event = row.module === 'inbox' ? eventOf(row.metadata) : null;
    if (row.action === 'LOGIN') {
      // The second step of signing in is the same signing in.
      if (row.at.getTime() - signedIn > 3 * 60_000) lines.push({ at: row.at, chatId: null, customer: null, kind: 'LOGIN' });
      signedIn = row.at.getTime();
    } else if (row.action === 'LOGOUT') lines.push({ at: row.at, chatId: null, customer: null, kind: 'LOGOUT' });
    else if (event) lines.push({ at: row.at, chatId: row.entityId, customer: null, kind: event });
    else lines.push({ at: row.at, chatId: null, customer: null, kind: 'OTHER', text: row.summaryAr });
  }
  lines.sort((a, b) => a.at.getTime() - b.at.getTime());
  const shown = lines.slice(0, MAX_LINES);

  const wanted = new Set([...shown.map((line) => line.chatId), ...figures.unanswered, figures.longestWait?.chatId ?? null]);
  const chats = await prisma.tellerChat.findMany({
    where: { id: { in: [...wanted].filter((id): id is string => Boolean(id)) } },
    select: { id: true, phone: true, name: true, status: true },
  });
  const records = await customerNames(chats.map((chat) => chat.phone));
  const known = new Map(
    chats.map((chat) => [chat.id, { status: chat.status, name: shownName(chat.phone, chat.name, records) ?? (chat.phone ? `+${chat.phone}` : 'عميل') }]),
  );

  return {
    lateMinutes,
    messages: figures.messages,
    customers: figures.customers,
    measured: figures.measured,
    averageWait: figures.averageWait,
    longestWait: figures.longestWait
      ? { waited: figures.longestWait.waited, customer: known.get(figures.longestWait.chatId)?.name ?? null }
      : null,
    late: figures.late,
    // Finished since, it waits for nothing.
    unanswered: figures.unanswered.flatMap((id) => {
      const chat = known.get(id);
      return chat && chat.status !== 'DONE' ? [{ chatId: id, customer: chat.name }] : [];
    }),
    days: figures.days,
    lines: shown.map((line) => {
      const chat = line.chatId ? known.get(line.chatId) : undefined;
      return { ...line, chatId: chat ? line.chatId : null, customer: chat?.name ?? null };
    }),
    more: lines.length > shown.length,
  };
}
