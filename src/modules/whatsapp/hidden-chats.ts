import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import { inboxMay } from '@/core/security/inbox-access';
import { OFFICE_OWNER } from './accounts';

const log = createLogger('whatsapp:hidden-chats');

/**
 * Conversations of the company's number the manager keeps from the staff: from
 * all of them, or from the people chosen alone.
 *
 * Hidden, one is gone for whoever it is hidden from — never for those who watch
 * the office's conversations: from the list, the search, the unread count, the remittances
 * taken from it and its files. To the rest it is not found, rather than
 * forbidden — that it exists is part of what is hidden. Nothing is deleted, and
 * what arrives in it is kept as before.
 */

export type Reader = { id: string; permissions?: readonly string[] };

export const seesHidden = (reader: Reader): boolean =>
  reader.permissions?.includes('customers.whatsapp.monitor') ?? false;

/** The people a conversation is hidden from, as kept: each id between commas, so one is never found inside another. */
export const peopleOf = (kept: string): string[] => kept.split(',').filter(Boolean);
export const keptPeople = (ids: readonly string[]): string => {
  const each = [...new Set(ids)].filter(Boolean);
  return each.length ? `,${each.join(',')},` : '';
};

/** The manager keeps the groups from this reader altogether. */
export const noGroups = (reader: Reader): boolean => !inboxMay(reader.permissions ?? [], 'groups');

/** The conversations hidden from this reader. */
const hiddenTo = (reader: Reader) => ({ OR: [{ hidden: true }, { hiddenFrom: { contains: `,${reader.id},` } }] });

/** What a reader's conversations are asked for with: the hidden from them left out. */
export const shownTo = (reader: Reader) => {
  const out = [
    ...(seesHidden(reader) ? [] : [{ NOT: hiddenTo(reader) }]),
    ...(noGroups(reader) ? [{ NOT: { chat: { endsWith: '@g.us' } } }] : []),
  ];
  return out.length ? { AND: out } : {};
};

/** Whether one already read is hidden from this reader. */
export const isHiddenTo = (row: { hidden: boolean; hiddenFrom: string }, reader: Reader): boolean =>
  !seesHidden(reader) && (row.hidden || peopleOf(row.hiddenFrom).includes(reader.id));

/**
 * What leaves a hidden customer's remittances out of a list: those taken from
 * the conversation, and those the bot took from the same number.
 */
export async function withoutHiddenNotices(reader: Reader) {
  if (seesHidden(reader)) return {};
  const rows = await prisma.tellerChat.findMany({ where: { ownerId: OFFICE_OWNER, ...hiddenTo(reader) }, select: { id: true, phone: true } });
  if (rows.length === 0) return {};
  const phones = rows.map((row) => row.phone).filter((phone): phone is string => Boolean(phone));
  return {
    AND: [
      { chatId: { notIn: rows.map((row) => row.id) } },
      // One with no number is kept: an exclusion alone would drop it.
      ...(phones.length ? [{ OR: [{ customerPhone: null }, { customerPhone: { notIn: phones } }] }] : []),
    ],
  };
}

export async function assertChatSeen(reader: Reader, chatId: string): Promise<void> {
  if (noGroups(reader)) {
    const group = await prisma.tellerChat.findFirst({ where: { id: chatId, chat: { endsWith: '@g.us' } }, select: { id: true } });
    if (group) throw errors.notFound('TellerChat', chatId);
  }
  if (seesHidden(reader)) return;
  const row = await prisma.tellerChat.findFirst({ where: { id: chatId, ...hiddenTo(reader) }, select: { id: true } });
  if (row) throw errors.notFound('TellerChat', chatId);
}

/** The same for a message, by the conversation it is in. */
export async function assertMessageSeen(reader: Reader, messageId: string): Promise<void> {
  if (seesHidden(reader)) return;
  const row = await prisma.tellerChatMessage.findFirst({ where: { id: messageId, chat: hiddenTo(reader) }, select: { id: true } });
  if (row) throw errors.notFound('TellerChatMessage', messageId);
}

/** The same for a remittance, by the conversation it was taken from. */
export async function assertNoticeSeen(reader: Reader, noticeId: string): Promise<void> {
  if (seesHidden(reader)) return;
  const seen = await prisma.remittanceNotice.findFirst({
    where: { id: noticeId, ...(await withoutHiddenNotices(reader)) },
    select: { id: true },
  });
  if (!seen) throw errors.notFound('RemittanceNotice', noticeId);
}

/** The same for one of the number's groups, by its WhatsApp address. */
export async function assertGroupSeen(reader: Reader, chat: string): Promise<void> {
  if (seesHidden(reader)) return;
  const row = await prisma.tellerChat.findFirst({ where: { ownerId: OFFICE_OWNER, chat, ...hiddenTo(reader) }, select: { id: true } });
  if (row) throw errors.notFound('TellerChat', chat);
}

/** The addresses of those hidden from the reader, to leave out of the number's groups. */
export async function hiddenAddresses(reader: Reader): Promise<Set<string>> {
  const rows = await prisma.tellerChat.findMany({ where: { ownerId: OFFICE_OWNER, ...hiddenTo(reader) }, select: { chat: true } });
  return new Set(rows.map((row) => row.chat));
}

/**
 * Whether a file came only through conversations hidden from the reader. One also seen in an
 * open conversation, or that is a bank transfer's receipt, is read as before.
 */
export async function onlyInHidden(reader: Reader, imageId: string): Promise<boolean> {
  const inHidden = await prisma.tellerChatMessage.findFirst({ where: { imageId, chat: hiddenTo(reader) }, select: { id: true } });
  if (!inHidden) return false;
  const [open, receipt, request] = await Promise.all([
    prisma.tellerChatMessage.findFirst({ where: { imageId, chat: { NOT: hiddenTo(reader) } }, select: { id: true } }),
    prisma.transferReceipt.findFirst({ where: { imageId }, select: { id: true } }),
    prisma.bankRequest.findFirst({ where: { receiptId: imageId }, select: { id: true } }),
  ]);
  return !open && !receipt && !request;
}

/** Hidden from all the staff, from the people named alone, or shown to everyone again. */
export async function setHidden(chatId: string, hidden: boolean, from: readonly string[] = []) {
  const row = await prisma.tellerChat.findFirst({ where: { id: chatId, ownerId: OFFICE_OWNER }, select: { id: true } });
  if (!row) throw errors.notFound('TellerChat', chatId);
  const named = hidden && from.length ? await prisma.user.findMany({ where: { id: { in: [...from] } }, select: { id: true } }) : [];
  // People named, and none of them known: refused, rather than taken as everyone.
  if (hidden && from.length && named.length === 0) throw errors.validation([{ path: 'from', message: 'Unknown people' }]);
  const people = named.map((person) => person.id);
  const everyone = hidden && people.length === 0;
  await prisma.tellerChat.update({ where: { id: row.id }, data: { hidden: everyone, hiddenFrom: keptPeople(people) } });
  log.info(hidden ? 'A conversation was hidden from the staff' : 'A conversation was shown to the staff again', { people: people.length });
  return { id: row.id, hidden, hiddenFrom: people };
}

/** Who a conversation can be hidden from: everyone active with the inbox, but those who watch it. */
export const inboxStaff = () => staffWho((may) => may('customers.whatsapp') && !may('customers.whatsapp.monitor'));

/** The staff whose permissions answer to what is asked; the active alone, unless those who left are wanted too. */
export async function staffWho(wanted: (may: (key: string) => boolean) => boolean, everyone = false) {
  const people = await prisma.user.findMany({
    where: everyone ? {} : { status: 'ACTIVE' },
    orderBy: { fullNameAr: 'asc' },
    select: {
      id: true,
      fullNameAr: true,
      fullNameEn: true,
      roles: {
        where: { role: { isActive: true } },
        select: { role: { select: { nameAr: true, nameEn: true, permissions: { select: { permission: { select: { key: true } } } } } } },
      },
      permissions: { select: { effect: true, expiresAt: true, permission: { select: { key: true } } } },
    },
  });
  const now = new Date();
  return people
    .filter((person) => {
      const own = person.permissions.filter((entry) => !entry.expiresAt || entry.expiresAt > now);
      const may = (key: string) =>
        !own.some((entry) => entry.effect === 'DENY' && entry.permission.key === key) &&
        (own.some((entry) => entry.permission.key === key) ||
          person.roles.some(({ role }) => role.permissions.some((entry) => entry.permission.key === key)));
      return wanted(may);
    })
    .map((person) => ({
      id: person.id,
      nameAr: person.fullNameAr,
      nameEn: person.fullNameEn,
      roleAr: person.roles.map(({ role }) => role.nameAr).join('، '),
      roleEn: person.roles.map(({ role }) => role.nameEn).join(', '),
    }));
}
