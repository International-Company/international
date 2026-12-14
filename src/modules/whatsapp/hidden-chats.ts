import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import { OFFICE_OWNER } from './accounts';

const log = createLogger('whatsapp:hidden-chats');

/**
 * Conversations of the company's number the manager keeps from the staff.
 *
 * Hidden, one is gone for everyone but those who watch the office's
 * conversations: from the list, the search, the unread count, the remittances
 * taken from it and its files. To the rest it is not found, rather than
 * forbidden — that it exists is part of what is hidden. Nothing is deleted, and
 * what arrives in it is kept as before.
 */

type Reader = { permissions?: readonly string[] };

export const seesHidden = (reader: Reader): boolean =>
  reader.permissions?.includes('customers.whatsapp.monitor') ?? false;

/**
 * What leaves a hidden customer's remittances out of a list: those taken from
 * the conversation, and those the bot took from the same number.
 */
export async function withoutHiddenNotices() {
  const rows = await prisma.tellerChat.findMany({ where: { ownerId: OFFICE_OWNER, hidden: true }, select: { id: true, phone: true } });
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
  if (seesHidden(reader)) return;
  const row = await prisma.tellerChat.findFirst({ where: { id: chatId, hidden: true }, select: { id: true } });
  if (row) throw errors.notFound('TellerChat', chatId);
}

/** The same for a message, by the conversation it is in. */
export async function assertMessageSeen(reader: Reader, messageId: string): Promise<void> {
  if (seesHidden(reader)) return;
  const row = await prisma.tellerChatMessage.findFirst({ where: { id: messageId, chat: { hidden: true } }, select: { id: true } });
  if (row) throw errors.notFound('TellerChatMessage', messageId);
}

/** The same for a remittance, by the conversation it was taken from. */
export async function assertNoticeSeen(reader: Reader, noticeId: string): Promise<void> {
  if (seesHidden(reader)) return;
  const seen = await prisma.remittanceNotice.findFirst({
    where: { id: noticeId, ...(await withoutHiddenNotices()) },
    select: { id: true },
  });
  if (!seen) throw errors.notFound('RemittanceNotice', noticeId);
}

/** The same for one of the number's groups, by its WhatsApp address. */
export async function assertGroupSeen(reader: Reader, chat: string): Promise<void> {
  if (seesHidden(reader)) return;
  const row = await prisma.tellerChat.findFirst({ where: { ownerId: OFFICE_OWNER, chat, hidden: true }, select: { id: true } });
  if (row) throw errors.notFound('TellerChat', chat);
}

/** The addresses of the hidden ones, to leave out of the number's groups. */
export async function hiddenAddresses(): Promise<Set<string>> {
  const rows = await prisma.tellerChat.findMany({ where: { ownerId: OFFICE_OWNER, hidden: true }, select: { chat: true } });
  return new Set(rows.map((row) => row.chat));
}

/**
 * Whether a file came only through hidden conversations. One also seen in an
 * open conversation, or that is a bank transfer's receipt, is read as before.
 */
export async function onlyInHidden(imageId: string): Promise<boolean> {
  const inHidden = await prisma.tellerChatMessage.findFirst({ where: { imageId, chat: { hidden: true } }, select: { id: true } });
  if (!inHidden) return false;
  const [open, receipt, request] = await Promise.all([
    prisma.tellerChatMessage.findFirst({ where: { imageId, chat: { hidden: false } }, select: { id: true } }),
    prisma.transferReceipt.findFirst({ where: { imageId }, select: { id: true } }),
    prisma.bankRequest.findFirst({ where: { receiptId: imageId }, select: { id: true } }),
  ]);
  return !open && !receipt && !request;
}

/** Hidden from the staff, or shown to them again. */
export async function setHidden(chatId: string, hidden: boolean) {
  const row = await prisma.tellerChat.findFirst({ where: { id: chatId, ownerId: OFFICE_OWNER }, select: { id: true } });
  if (!row) throw errors.notFound('TellerChat', chatId);
  await prisma.tellerChat.update({ where: { id: row.id }, data: { hidden } });
  log.info(hidden ? 'A conversation was hidden from the staff' : 'A conversation was shown to the staff again');
  return { id: row.id, hidden };
}
