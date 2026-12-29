import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import * as audit from '@/modules/audit/audit.service';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { plain } from '@/lib/arabic-search';
import { normalizeDigits } from '@/core/money/money';

/**
 * Each customer's own WhatsApp groups on the company number. The staff link
 * them, from the group in the inbox or from the page of groups; the system only
 * suggests — by a customer's number among those who wrote in the group, or by
 * their name in the group's — and never links on its own.
 */

const GROUP = '@g.us';
const CUSTOMER = { id: true, code: true, fullNameAr: true, fullNameEn: true, phone: true } as const;

export interface LinkedCustomer {
  id: string;
  code: string;
  fullNameAr: string;
  fullNameEn: string;
  phone: string | null;
}

interface Actor {
  id: string;
  name: string;
}

/** A group of the company number, by its conversation; anything else is not found. */
async function officeGroup(chatId: string) {
  const row = await prisma.tellerChat.findFirst({
    where: { id: chatId, ownerId: OFFICE_OWNER },
    select: { id: true, chat: true, name: true },
  });
  if (!row || !row.chat.endsWith(GROUP)) throw errors.notFound('TellerChat', chatId);
  return row;
}

/** Whose group this conversation is, if anyone's. */
export async function customerOfGroup(chatId: string): Promise<LinkedCustomer | null> {
  const group = await officeGroup(chatId);
  const link = await prisma.customerGroup.findFirst({
    where: { chat: group.chat },
    orderBy: { createdAt: 'desc' },
    select: { customer: { select: CUSTOMER } },
  });
  return link?.customer ?? null;
}

/** A group given to a customer. One group is one customer's: another's is refused, never taken from them. */
export async function linkGroup(chatId: string, customerId: string, actor: Actor): Promise<LinkedCustomer> {
  const group = await officeGroup(chatId);
  const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: CUSTOMER });
  if (!customer) throw errors.notFound('Customer', customerId);

  const held = await prisma.customerGroup.findFirst({
    where: { chat: group.chat },
    select: { customerId: true, customer: { select: { code: true, fullNameAr: true } } },
  });
  if (held?.customerId === customerId) return customer;
  if (held) {
    throw errors.conflict('The group is linked to another customer', 'errors.groupLinkedElsewhere', {
      name: held.customer.fullNameAr,
      code: held.customer.code,
    });
  }

  const link = await prisma.customerGroup.create({
    data: { customerId, chat: group.chat, createdById: actor.id },
  });
  await audit.record({
    action: 'CREATE',
    module: 'customers',
    entityType: 'CustomerGroup',
    entityId: link.id,
    summaryEn: `Linked a WhatsApp group to customer ${customer.code}`,
    summaryAr: `ربط مجموعة واتساب «${group.name ?? ''}» بالعميل ${customer.code}`,
    actor,
    after: { customerId, chat: group.chat },
  });
  return customer;
}

/** The group no longer anyone's. */
export async function unlinkGroup(chatId: string, actor: Actor): Promise<void> {
  const group = await officeGroup(chatId);
  const links = await prisma.customerGroup.findMany({
    where: { chat: group.chat },
    select: { id: true, customerId: true, customer: { select: { code: true } } },
  });
  if (links.length === 0) return;
  await prisma.customerGroup.deleteMany({ where: { id: { in: links.map((link) => link.id) } } });
  for (const link of links) {
    await audit.record({
      action: 'DELETE',
      module: 'customers',
      entityType: 'CustomerGroup',
      entityId: link.id,
      summaryEn: `Unlinked a WhatsApp group from customer ${link.customer.code}`,
      summaryAr: `فكّ ربط مجموعة واتساب «${group.name ?? ''}» عن العميل ${link.customer.code}`,
      actor,
      before: { customerId: link.customerId, chat: group.chat },
    });
  }
}

/** A phone as compared: its last nine digits, so 059…, 97059… and 97259… meet. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = normalizeDigits(phone ?? '').replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(-9) : null;
}

/** The words of a name as compared, without the article: «الخليلي» and «خليلي» meet. */
export function nameWords(name: string | null | undefined): string[] {
  return plain(name)
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => (word.length > 3 && word.startsWith('ال') ? word.slice(2) : word));
}

/** Whether every word of a customer's name, two at least, is in the group's name. */
export function nameInGroup(groupWords: readonly string[], customerWords: readonly string[]): boolean {
  if (customerWords.length < 2) return false;
  const have = new Set(groupWords);
  return customerWords.every((word) => have.has(word));
}

export interface GroupRow {
  chatId: string;
  name: string | null;
  lastMessageAt: Date;
  customer: LinkedCustomer | null;
  suggestion: { customer: LinkedCustomer; by: 'phone' | 'name' } | null;
}

/**
 * Every group of the company number the reader sees: those linked, with their
 * customer, and the rest, each with the customer it most likely is.
 */
export async function groupsAndSuggestions(visible: object): Promise<GroupRow[]> {
  const chats = await prisma.tellerChat.findMany({
    where: { AND: [{ ownerId: OFFICE_OWNER, chat: { endsWith: GROUP } }, visible] },
    select: { id: true, chat: true, name: true, lastMessageAt: true },
    orderBy: { lastMessageAt: 'desc' },
    take: 1000,
  });
  if (chats.length === 0) return [];

  const links = await prisma.customerGroup.findMany({
    where: { chat: { in: chats.map((chat) => chat.chat) } },
    orderBy: { createdAt: 'asc' },
    select: { chat: true, customer: { select: CUSTOMER } },
  });
  const linked = new Map(links.map((link) => [link.chat, link.customer]));
  const open = chats.filter((chat) => !linked.has(chat.chat));

  // Who wrote in each open group, by number: a customer among them is most likely whose it is.
  const writers = open.length
    ? await prisma.tellerChatMessage.groupBy({
        by: ['chatId', 'authorJid'],
        where: { chatId: { in: open.map((chat) => chat.id) }, fromMe: false, authorJid: { endsWith: '@s.whatsapp.net' } },
      })
    : [];
  const customers = open.length
    ? await prisma.customer.findMany({ select: { ...CUSTOMER, altPhone: true, isBlocked: true } })
    : [];
  const byPhone = new Map<string, LinkedCustomer[]>();
  for (const customer of customers) {
    for (const key of new Set([phoneKey(customer.phone), phoneKey(customer.altPhone)])) {
      if (!key) continue;
      byPhone.set(key, [...(byPhone.get(key) ?? []), customer]);
    }
  }
  const named = customers.map((customer) => ({ customer, words: nameWords(customer.fullNameAr) }));
  const strip = ({ id, code, fullNameAr, fullNameEn, phone }: LinkedCustomer): LinkedCustomer => ({
    id,
    code,
    fullNameAr,
    fullNameEn,
    phone,
  });

  const suggest = (chat: (typeof chats)[number]): GroupRow['suggestion'] => {
    const found = new Map<string, LinkedCustomer>();
    for (const writer of writers) {
      if (writer.chatId !== chat.id) continue;
      for (const customer of byPhone.get(phoneKey(writer.authorJid?.split('@')[0]) ?? '') ?? []) found.set(customer.id, customer);
    }
    // One customer among the writers is theirs; several is no answer.
    if (found.size === 1) return { customer: strip([...found.values()][0]!), by: 'phone' };

    const words = nameWords(chat.name);
    if (words.length < 2) return null;
    const matches = named.filter((entry) => nameInGroup(words, entry.words));
    if (matches.length === 0) return null;
    // The fullest name that fits; two of the same length cannot be told apart.
    const longest = Math.max(...matches.map((entry) => entry.words.length));
    const best = matches.filter((entry) => entry.words.length === longest);
    return best.length === 1 ? { customer: strip(best[0]!.customer), by: 'name' } : null;
  };

  return chats.map((chat) => {
    const customer = linked.get(chat.chat) ?? null;
    return {
      chatId: chat.id,
      name: chat.name,
      lastMessageAt: chat.lastMessageAt,
      customer,
      suggestion: customer ? null : suggest(chat),
    };
  });
}

/** How long back a photo the customer posted may be answered with their receipt. */
const PHOTOS_SINCE_MS = 3 * 24 * 60 * 60_000;

/**
 * A customer's groups, for the receiving screen: each with the photos posted
 * in it lately — the transfer's notice among them, most likely the newest —
 * that the receipt may answer.
 */
export async function receiptTargets(customerId: string) {
  const links = await prisma.customerGroup.findMany({ where: { customerId }, select: { chat: true } });
  if (links.length === 0) return [];
  const chats = await prisma.tellerChat.findMany({
    where: { ownerId: OFFICE_OWNER, chat: { in: links.map((link) => link.chat) } },
    select: { id: true, name: true, lastMessageAt: true },
    orderBy: { lastMessageAt: 'desc' },
  });
  if (chats.length === 0) return [];
  const photos = await prisma.tellerChatMessage.findMany({
    where: {
      chatId: { in: chats.map((chat) => chat.id) },
      fromMe: false,
      imageId: { not: null },
      waId: { not: null },
      deletedAt: null,
      OR: [{ mediaKind: 'image' }, { mediaKind: null }],
      createdAt: { gte: new Date(Date.now() - PHOTOS_SINCE_MS) },
    },
    orderBy: { createdAt: 'desc' },
    take: 40,
    select: { id: true, chatId: true, authorName: true, createdAt: true },
  });
  return chats.map((chat) => ({
    chatId: chat.id,
    name: chat.name,
    photos: photos
      .filter((photo) => photo.chatId === chat.id)
      .slice(0, 8)
      .map(({ id, authorName, createdAt }) => ({ id, authorName, createdAt })),
  }));
}

/** A photo of one of the customer's groups, to the receiving screen: none of any other group. */
export async function receiptPhoto(customerId: string, messageId: string) {
  const message = await prisma.tellerChatMessage.findUnique({
    where: { id: messageId },
    select: { imageId: true, fromMe: true, chat: { select: { ownerId: true, chat: true } } },
  });
  const linked =
    message?.imageId &&
    message.chat.ownerId === OFFICE_OWNER &&
    (await prisma.customerGroup.findFirst({ where: { customerId, chat: message.chat.chat }, select: { id: true } }));
  if (!message?.imageId || !linked) throw errors.notFound('TellerChatMessage', messageId);
  const image = await prisma.chatImage.findUnique({ where: { id: message.imageId }, select: { data: true, mimeType: true } });
  if (!image) throw errors.notFound('ChatImage', message.imageId);
  return image;
}

/** Whether a conversation is one of this customer's groups on the company number. */
export async function isCustomerGroup(customerId: string, chatId: string): Promise<boolean> {
  const chat = await prisma.tellerChat.findFirst({ where: { id: chatId, ownerId: OFFICE_OWNER }, select: { chat: true } });
  if (!chat) return false;
  return Boolean(await prisma.customerGroup.findFirst({ where: { customerId, chat: chat.chat }, select: { id: true } }));
}
