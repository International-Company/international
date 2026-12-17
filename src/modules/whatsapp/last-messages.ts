import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/core/db/prisma';

/**
 * The last message of each conversation, for the lists.
 *
 * Asked through the relation ("messages, newest first, take one") the database
 * client reads every message of every conversation listed and throws away all
 * but the last — again for each open inbox, every few seconds, and more with
 * each day's messages. Here the newest of each is found through the index on
 * (conversation, time), and only those are read.
 */

const idsOf = (rows: { id: string | null }[]) => rows.flatMap((row) => (row.id ? [row.id] : []));

/** By conversation, of the numbers' own conversations. */
export async function lastTellerMessages(chatIds: string[]) {
  if (chatIds.length === 0) return new Map<string, never>();
  const newest = await prisma.$queryRaw<{ id: string | null }[]>`
    SELECT (SELECT m."id" FROM "teller_chat_messages" m WHERE m."chatId" = c."id" ORDER BY m."createdAt" DESC LIMIT 1) AS "id"
    FROM "teller_chats" c WHERE c."id" IN (${Prisma.join(chatIds)})`;
  const rows = await prisma.tellerChatMessage.findMany({
    where: { id: { in: idsOf(newest) } },
    select: { chatId: true, text: true, fromMe: true, authorName: true, imageId: true, mediaKind: true, deletedAt: true, ack: true },
  });
  return new Map(rows.map((row) => [row.chatId, row]));
}

/** By conversation, of the private number's. */
export async function lastBotMessages(conversationIds: string[]) {
  if (conversationIds.length === 0) return new Map<string, never>();
  const newest = await prisma.$queryRaw<{ id: string | null }[]>`
    SELECT (SELECT m."id" FROM "bot_messages" m WHERE m."conversationId" = c."id" ORDER BY m."createdAt" DESC LIMIT 1) AS "id"
    FROM "bot_conversations" c WHERE c."id" IN (${Prisma.join(conversationIds)})`;
  const rows = await prisma.botMessage.findMany({
    where: { id: { in: idsOf(newest) } },
    select: { conversationId: true, text: true, role: true, imageId: true, mediaKind: true, deletedAt: true, ack: true },
  });
  return new Map(rows.map((row) => [row.conversationId, row]));
}
