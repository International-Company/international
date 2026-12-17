import 'server-only';
import type { WASocket } from '@whiskeysockets/baileys';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import { customerNames, shownName } from './chat-names';
import { addressesOf, addTo, canInvite, makeGroup, plainJid, type Refusal } from './group-people';
import { assertChatSeen, isHiddenTo, shownTo, type Reader } from './hidden-chats';
import { candidateNumbers } from './inbox-numbers';
import { distinct, mentionName } from './mentions';
import { answer, followGroup, namesOf, socketOf, startChat, type StaffMember } from './teller-whatsapp.service';

/**
 * Groups made from the inbox: real WhatsApp groups of the number, with its
 * customers in them, and people added to one it is already in.
 */

const log = createLogger('whatsapp-groups');

/** A person to put in a group: one of the number's conversations, or a number typed. */
export type PersonRef = { chatId: string } | { phone: string };

interface Person {
  ref: PersonRef;
  name: string | null;
  phone: string | null;
  jid: string | null;
  refused: Refusal | null;
}

export interface RefusedPerson {
  ref: PersonRef;
  name: string | null;
  phone: string | null;
  reason: Refusal;
  canInvite: boolean;
}

const numberOf = (jid: string | null | undefined) => (jid?.endsWith('@s.whatsapp.net') ? jid.split('@')[0]! : null);

/** The number as WhatsApp knows it; a local one may be 970 or 972, and only WhatsApp knows which. */
async function lookUp(sock: WASocket, typed: string): Promise<{ jid: string } | { refused: Refusal }> {
  let answered = false;
  for (const digits of candidateNumbers(typed)) {
    const found = await sock.onWhatsApp(`${digits}@s.whatsapp.net`).catch(() => undefined);
    if (found) answered = true;
    const jid = plainJid(found?.find((entry) => entry.exists)?.jid);
    if (jid) return { jid };
  }
  // WhatsApp not answering is not the number having no WhatsApp.
  return { refused: answered ? 'noWhatsapp' : 'failed' };
}

async function peopleFor(ownerId: string, sock: WASocket, refs: readonly PersonRef[], reader: Reader): Promise<Person[]> {
  const people: Person[] = [];
  for (const ref of refs) {
    if ('chatId' in ref) {
      await assertChatSeen(reader, ref.chatId);
      const row = await prisma.tellerChat.findFirst({ where: { id: ref.chatId, ownerId }, select: { chat: true, phone: true, name: true } });
      if (!row || row.chat.endsWith('@g.us')) throw errors.notFound('TellerChat', ref.chatId);
      people.push({
        ref,
        name: row.name,
        phone: row.phone,
        jid: row.phone ? `${row.phone}@s.whatsapp.net` : plainJid(row.chat),
        refused: null,
      });
      continue;
    }
    if (candidateNumbers(ref.phone).length === 0) {
      throw errors.precondition('That is not a phone number', 'errors.inboxBadNumber');
    }
    const found = await lookUp(sock, ref.phone);
    if ('refused' in found) {
      people.push({ ref, name: null, phone: ref.phone.replace(/\D/g, ''), jid: null, refused: found.refused });
      continue;
    }
    const phone = numberOf(found.jid);
    const known = await prisma.tellerChat.findFirst({
      where: { ownerId, OR: [{ chat: found.jid }, ...(phone ? [{ phone }] : [])] },
      select: { name: true, hidden: true, hiddenFrom: true },
    });
    // Kept from the staff: not reached by typing the number either, as with a new conversation.
    const withManager = Boolean(known && isHiddenTo(known, reader));
    people.push({
      ref,
      name: withManager ? null : (known?.name ?? null),
      phone: phone ?? ref.phone.replace(/\D/g, ''),
      jid: withManager ? null : found.jid,
      refused: withManager ? 'manager' : null,
    });
  }
  const records = await customerNames(people.filter((person) => person.refused !== 'manager').map((person) => person.phone));
  for (const person of people) {
    if (person.refused !== 'manager') person.name = shownName(person.phone, person.name, records);
  }
  // Chosen from the list and typed as well, a person is one; the number itself is in its own group already.
  const mine = new Set([plainJid(sock.user?.id), plainJid(sock.user?.lid)]);
  const seen = new Set<string>();
  return people.filter((person) => {
    if (!person.jid) return true;
    if (mine.has(person.jid) || seen.has(person.jid)) return false;
    seen.add(person.jid);
    return true;
  });
}

const jidsOf = (people: readonly Person[]) => people.map((person) => person.jid).filter((jid): jid is string => Boolean(jid));

function told(people: readonly Person[], refused: ReadonlyMap<string, Refusal>) {
  const out: RefusedPerson[] = people.flatMap((person) => {
    const reason = person.refused ?? (person.jid ? refused.get(person.jid) : undefined);
    return reason ? [{ ref: person.ref, name: person.name, phone: person.phone, reason, canInvite: canInvite(reason) }] : [];
  });
  return { added: people.length - out.length, refused: out };
}

/** Makes a group with these people in it, followed at once so what is written in it is answered from the inbox. */
export async function createGroup(ownerId: string, name: string, refs: readonly PersonRef[], reader: Reader) {
  const sock = socketOf(ownerId);
  const people = await peopleFor(ownerId, sock, refs, reader);
  const jids = jidsOf(people);
  if (jids.length === 0) throw errors.precondition('None of them can be added', 'errors.groupNobody');
  const made = await makeGroup(sock, name, jids).catch((error) => {
    log.warn('A group was not made', { error });
    throw errors.precondition('WhatsApp did not make the group', 'errors.groupNotMade');
  });
  const { id } = await followGroup(ownerId, made.chat, true);
  return { id: id!, ...told(people, made.refused) };
}

async function groupRow(ownerId: string, id: string) {
  const row = await prisma.tellerChat.findFirst({ where: { id, ownerId }, select: { chat: true, name: true } });
  if (!row || !row.chat.endsWith('@g.us')) throw errors.notFound('TellerChat', id);
  return row;
}

/** Who is in the group, the admins first, and whether this number may add to it. */
export async function groupMembers(ownerId: string, id: string, reader: Reader) {
  const row = await groupRow(ownerId, id);
  const sock = socketOf(ownerId);
  const meta = await sock.groupMetadata(row.chat).catch((error) => {
    log.warn('Could not read a group’s members', { error });
    throw errors.precondition('WhatsApp did not answer', 'errors.groupNoAnswer');
  });
  const mine = [plainJid(sock.user?.id), plainJid(sock.user?.lid)];
  const members = meta.participants.map((member) => {
    const addresses = addressesOf(member);
    return {
      id: member.id,
      addresses,
      phone: addresses.map(numberOf).find(Boolean) ?? null,
      admin: Boolean(member.admin),
      me: addresses.some((jid) => mine.includes(jid)),
    };
  });
  const phones = members.map((member) => member.phone).filter((phone): phone is string => Boolean(phone));
  const [chats, records] = await Promise.all([
    // The name they go by, from their own conversation: not from one kept from the reader.
    prisma.tellerChat.findMany({
      where: {
        ownerId,
        ...shownTo(reader),
        OR: [{ phone: { in: phones } }, { chat: { in: members.flatMap((member) => member.addresses) } }],
      },
      select: { id: true, chat: true, phone: true, name: true },
    }),
    customerNames(phones),
  ]);
  const me = members.find((member) => member.me);
  const named = members.map(({ addresses, ...member }) => {
    const chat = chats.find((entry) => (member.phone && entry.phone === member.phone) || addresses.includes(entry.chat));
    const phone = member.phone ?? chat?.phone ?? null;
    return { ...member, phone, chatId: chat?.id ?? null, name: shownName(phone, chat?.name, records) };
  });
  // Nobody's conversation here: the name they write under in groups.
  const jidOf = (member: { id: string }) => plainJid(member.id) ?? member.id;
  const written = await namesOf(
    ownerId,
    named.filter((member) => !member.name && !member.me).map((member) => ({ jid: jidOf(member), phone: member.phone })),
  );
  const people = named.map((member) => ({ ...member, name: member.name ?? written.get(jidOf(member)) ?? null }));
  // What each is written as after an @.
  const mentions = new Map(
    distinct(
      people.flatMap((member) => {
        const name = mentionName(member.name ?? '') || member.phone;
        return name && !member.me ? [{ jid: jidOf(member), name }] : [];
      }),
    ).map((one) => [one.jid, one]),
  );
  return {
    canAdd: Boolean(me?.admin || meta.memberAddMode),
    members: people
      .map((member) => ({ ...member, mention: mentions.get(jidOf(member)) ?? null }))
      .sort((a, b) => Number(b.me) - Number(a.me) || Number(b.admin) - Number(a.admin) || Number(!a.name) - Number(!b.name) || (a.name ?? '').localeCompare(b.name ?? '', 'ar')),
  };
}

export async function addMembers(ownerId: string, id: string, refs: readonly PersonRef[], reader: Reader) {
  const row = await groupRow(ownerId, id);
  const sock = socketOf(ownerId);
  const people = await peopleFor(ownerId, sock, refs, reader);
  const refused = await addTo(sock, row.chat, jidsOf(people)).catch((error) => {
    log.warn('People were not added to a group', { error });
    throw errors.precondition('WhatsApp did not add them', 'errors.groupNotAdded');
  });
  return told(people, refused);
}

/** The group's link, sent to a person WhatsApp would not add: in their own conversation, as any message is. */
export async function inviteToGroup(ownerId: string, id: string, ref: PersonRef, by: StaffMember, reader: Reader) {
  const row = await groupRow(ownerId, id);
  if ('chatId' in ref) await assertChatSeen(reader, ref.chatId);
  const code = await socketOf(ownerId)
    .groupInviteCode(row.chat)
    .catch((error) => {
      log.warn('WhatsApp gave no link for a group', { error });
      return undefined;
    });
  if (!code) throw errors.precondition('WhatsApp gave no link for the group', 'errors.groupNoLink');
  const words = `ندعوك للانضمام إلى مجموعة «${row.name ?? 'واتساب'}» على واتساب:\nhttps://chat.whatsapp.com/${code}`;
  if ('chatId' in ref) await answer(ownerId, ref.chatId, words, undefined, undefined, by);
  else await startChat(ownerId, ref.phone, words, by, reader);
  return { sent: true };
}
