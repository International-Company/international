import 'server-only';
import { isHiddenTo, keptPeople, peopleOf, seesHidden, shownTo, type Reader } from './hidden-chats';
import { currentWaVersion } from './wa-version';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  normalizeMessageContent,
  proto,
  type BinaryNode,
  type WASocket,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { prisma } from '@/core/db/prisma';
import { wordsIn } from '@/core/db/search';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import * as settings from '@/modules/settings/settings.service';
import { toVoiceNote } from './voice-note';
import { reactionsOf, withReaction } from './reactions';
import { isPrivateChat, OFFICE_OWNER, REFUSED_CODE, refusedWait, TELLER_SESSION_PREFIX, tellerSessionPrefix } from './accounts';
import { clearSession, databaseAuthState, hasSession } from './auth-state';
import { mediaMark } from './bot-store';
import { keepImage, keepMedia, MAX_KEPT_MEDIA, readyImage, type MediaKind } from './chat-images';
import { customerNames, shownName } from './chat-names';
import { lastTellerMessages } from './last-messages';
import { plainJid } from './group-people';
import { distinct, fromWhatsapp, mentionName, readMentions, toWhatsapp, writeMentions, type Mention } from './mentions';
import { readFile } from './outgoing-file';
import { mentionedIn, quoteOf, quotedStanzaId } from './wa-quote';
import { changeRefusal, changesAllowed } from './message-change';
import { candidateNumbers } from './inbox-numbers';
import { afterMessage, snippetAround, waitingSinceOf, type ChatStatus } from './chat-status';
import { ackOf, HeardAcks, ON_ITS_WAY, TAKEN } from './send-ack';
import { installSignalFilter, isOwnDecryptFailure, countHidden, isParkedContactsSync, noteParkedContactsSync } from './signal-noise';

/**
 * Each teller's own WhatsApp number, linked by the teller from the inbox.
 *
 * Kept apart from the office's numbers: no bot, no groups, no forwarding. What
 * people write to it, and what the teller writes from it here or on the phone,
 * is kept for that teller alone — the manager does not read it.
 */

const log = createLogger('whatsapp-teller');

/** Past this a message missed while the link was down is not shown as new. */
const STALE_AFTER_MS = 30 * 60_000;
const REPLACED_WAIT_MS = 2 * 60_000;
/** An attempt with no answer either way by now will not have one. */
const STUCK_AFTER_MS = 90_000;
const MAX_TEXT = 2000;

type Status = 'OFF' | 'CONNECTING' | 'WAITING_QR' | 'CONNECTED';

interface Holder {
  sock: WASocket | null;
  status: Status;
  qr: string | null;
  me: string | null;
  error: string | null;
  retry: ReturnType<typeof setTimeout> | null;
  generation: number;
  /** Since when the linked number has been off the line. */
  downSince?: number | null;
  /** The last reason a line was closed for, as written to the log. */
  toldClose?: { code: string; at: number };
  /** Refused by WhatsApp (403) this many times in a row; nothing once it opens. */
  refused?: number;
  /** Linking by number rather than QR: the number, then the code WhatsApp gives for it. */
  pairPhone: string | null;
  pairingCode: string | null;
  /** The names of the number's groups, read once each. */
  groupNames?: Map<string, string>;
  /** The groups the teller follows from the inbox: the only ones read. */
  followed?: Set<string>;
}

const globalForTellers = globalThis as unknown as {
  __ifmsTellerNumbers?: Map<string, Holder>;
  /** Whether the numbers were brought back on since the server started. */
  __ifmsTellersResumed?: boolean;
};
const holders: Map<string, Holder> = (globalForTellers.__ifmsTellerNumbers ??= new Map());

/** What WhatsApp answered of the messages handed to it. */
const heardAcks = new HeardAcks();

/** A message taken or refused, written on it; one that reached the phone already is past both. */
async function noteAck(ownerId: string, waId: string, ack: number): Promise<void> {
  await prisma.tellerChatMessage.updateMany({
    where: { waId, fromMe: true, chat: { ownerId }, OR: [{ ack: null }, { ack: { lt: ack === TAKEN ? TAKEN : 3 } }] },
    data: { ack },
  });
}

installSignalFilter();

const holderOf = (userId: string): Holder => {
  let found = holders.get(userId);
  if (!found) {
    found = {
      sock: null,
      status: 'OFF',
      qr: null,
      me: null,
      error: null,
      retry: null,
      generation: 0,
      pairPhone: null,
      pairingCode: null,
    };
    holders.set(userId, found);
  }
  return found;
};

const quiet = {
  level: 'warn',
  child() {
    return quiet;
  },
  trace() {},
  debug() {},
  info() {},
  warn(obj: unknown, msg?: string) {
    if (isParkedContactsSync(obj, msg)) {
      noteParkedContactsSync();
      return;
    }
    log.warn(msg ?? 'baileys', { detail: obj });
  },
  error(obj: unknown, msg?: string) {
    if (isOwnDecryptFailure(obj, msg)) {
      countHidden();
      return;
    }
    log.error(msg ?? 'baileys', { detail: obj });
  },
};

const digitsOf = (jid: string | null | undefined) =>
  jid?.endsWith('@s.whatsapp.net') ? jid.split('@')[0]!.split(':')[0]! : null;

/** Who of the staff wrote a message from the system. */
export interface StaffMember {
  id: string;
  name: string;
}

interface KeepExtra {
  mediaId?: string | null;
  mediaKind?: string | null;
  waId?: string | null;
  quotedWaId?: string | null;
  /** The name the customer goes by on WhatsApp. */
  name?: string | null;
  /** In a group: the group's own name, and who wrote this message. */
  groupName?: string | null;
  authorName?: string | null;
  /** In a group: the writer's address. */
  authorJid?: string | null;
  /** Whom the words mention, their names already in them. */
  mentions?: Mention[];
  /** The words as WhatsApp gave them, for what reads an agent's answer by itself. */
  heard?: string;
  /** Ours, written from the system: who of the staff wrote it, shown to the staff alone. */
  staff?: StaffMember | null;
  /** How far one of ours got, see `send-ack`: taken, unless said to be still on its way. */
  ack?: number | null;
}

/**
 * Keeps one message of a teller's conversation.
 *
 * WhatsApp writes to a person under their number or under a hidden id (@lid),
 * and the same person can arrive under both; they are one conversation, found
 * by either.
 */
async function keep(
  ownerId: string,
  chat: string,
  phoneJid: string | null,
  fromMe: boolean,
  text: string,
  extra: KeepExtra = {},
): Promise<string> {
  // A group is found by its address alone: it has no number, and its members are not it.
  const group = chat.endsWith('@g.us');
  const phone = group ? null : (digitsOf(phoneJid) ?? digitsOf(chat));
  const now = new Date();
  const found = await prisma.tellerChat.findFirst({
    where: { ownerId, OR: [{ chat }, ...(phone ? [{ phone }] : [])] },
    orderBy: { lastMessageAt: 'desc' },
    select: { id: true, phone: true, status: true, waitingSince: true },
  });
  // Its number newly known: a second conversation kept for the same person is merged into one now, not at the next link.
  let learned = Boolean(phone && found && found.phone !== phone);
  // A conversation kept under this hidden id with no number yet is given it, to be merged with the one under the number.
  if (phone && chat.endsWith('@lid')) {
    const orphans = await prisma.tellerChat.updateMany({ where: { ownerId, chat, phone: null }, data: { phone } });
    if (orphans.count > 0) learned = true;
  }
  const named = group
    ? extra.groupName?.trim()
      ? { name: extra.groupName.trim().slice(0, 80) }
      : {}
    : !fromMe && extra.name?.trim()
      ? { name: extra.name.trim().slice(0, 80) }
      : {};
  const mentionsUs = !fromMe && group && Boolean(extra.mentions?.some((one) => one.me));
  const counted = fromMe ? {} : { unread: { increment: 1 }, ...(mentionsUs ? { mentioned: { increment: 1 } } : {}) };
  const standing = afterMessage(found ?? { status: 'OPEN', waitingSince: null }, { fromMe, group, at: now });
  const row = found
    ? await prisma.tellerChat.update({
        where: { id: found.id },
        data: { lastMessageAt: now, ...(phone ? { phone } : {}), ...named, ...counted, ...standing },
        select: { id: true },
      })
    : await prisma.tellerChat.create({
        data: { ownerId, chat, phone, lastMessageAt: now, ...named, unread: fromMe ? 0 : 1, mentioned: mentionsUs ? 1 : 0, ...standing },
        select: { id: true },
      });
  const quoted = extra.quotedWaId
    ? await prisma.tellerChatMessage.findFirst({
        where: { chatId: row.id, waId: extra.quotedWaId },
        select: { id: true },
      })
    : null;
  const kept = await prisma.tellerChatMessage.create({
    select: { id: true },
    data: {
      chatId: row.id,
      fromMe,
      authorName: fromMe
        ? (extra.staff?.name.trim().slice(0, 80) || null)
        : group
          ? (extra.authorName?.trim().slice(0, 80) || null)
          : null,
      staffId: fromMe ? (extra.staff?.id ?? null) : null,
      authorJid: group && !fromMe ? (extra.authorJid ?? null) : null,
      mentions: group ? writeMentions(extra.mentions ?? []) : null,
      text: text.slice(0, MAX_TEXT),
      imageId: extra.mediaId ?? null,
      mediaKind: extra.mediaKind ?? null,
      waId: extra.waId ?? null,
      quotedId: quoted?.id ?? null,
      ack: fromMe ? (extra.ack ?? 2) : null,
    },
  });
  // WhatsApp answered before the message was written down.
  const answered = fromMe && extra.ack === ON_ITS_WAY && extra.waId ? heardAcks.take(extra.waId) : undefined;
  if (answered !== undefined) await noteAck(ownerId, extra.waId!, answered).catch(() => undefined);
  if (learned) void mergeTwins(ownerId).catch((error) => log.warn('Could not merge conversations', { error }));
  // An agent's word in their group: a plain yes under a notice confirms it.
  const heard = extra.heard ?? text;
  if (group && !fromMe && text.trim()) {
    void import('./agent-auto-confirm')
      .then(({ confirmFromAgentReply }) =>
        confirmFromAgentReply({
          ownerId,
          chatId: row.id,
          agentChat: chat,
          quotedId: quoted?.id ?? null,
          text: heard,
          author: extra.authorName ?? null,
        }),
      )
      .catch((error) => log.warn('Could not read an agent’s answer for a notice', { error }));
    // And read for what it says — confirmed, refused, asking, another sum — to show beside the remittance.
    void import('./agent-reading.service')
      .then(({ readAgentReply }) =>
        readAgentReply({ ownerId, agentChat: chat, messageId: kept.id, quotedId: quoted?.id ?? null, text: heard }),
      )
      .catch(() => undefined);
  }
  // A customer asking after their transfer: answered at once, when there is one to speak of.
  if (!group && !fromMe && text.trim()) {
    void import('./transfer-status')
      .then(({ answerStatus }) => answerStatus(ownerId, row.id, phone, text))
      .catch(() => undefined);
  }
  // A remittance notice sent on a number the office chose: taken in by itself; nothing on any other.
  if (!group && !fromMe && extra.mediaId && extra.mediaKind === 'image') {
    void import('./remittance-intake.service')
      .then(({ intakePhoto }) => intakePhoto({ ownerId, chatId: row.id, messageId: kept.id, imageId: extra.mediaId!, caption: text }))
      .catch(() => undefined);
  } else if (!group && !fromMe && text.trim()) {
    void import('./remittance-intake.service')
      .then(({ intakeAnswer }) => intakeAnswer({ ownerId, chatId: row.id, text }))
      .catch(() => undefined);
  }
  return row.id;
}

/**
 * Conversations kept twice for one person, before they were found by number as
 * well as by address, made one again: the older's messages move to the newer.
 */
async function mergeTwins(ownerId: string): Promise<void> {
  const rows = await prisma.tellerChat.findMany({
    where: { ownerId, phone: { not: null } },
    orderBy: { lastMessageAt: 'desc' },
    select: { id: true, phone: true, unread: true, hidden: true, hiddenFrom: true },
  });
  const kept = new Map<string, { id: string; unread: number; hiddenFrom: string }>();
  for (const row of rows) {
    const first = kept.get(row.phone!);
    if (!first) {
      kept.set(row.phone!, { id: row.id, unread: row.unread, hiddenFrom: row.hiddenFrom });
      continue;
    }
    first.hiddenFrom = keptPeople([...peopleOf(first.hiddenFrom), ...peopleOf(row.hiddenFrom)]);
    await prisma.$transaction([
      prisma.tellerChatMessage.updateMany({
        where: { chatId: row.id },
        data: { chatId: first.id },
      }),
      prisma.tellerChat.update({
        where: { id: first.id },
        // Hidden under either address, it stays hidden as one.
        data: { unread: { increment: row.unread }, hiddenFrom: first.hiddenFrom, ...(row.hidden ? { hidden: true } : {}) },
      }),
      // What points at the twin by its id goes with its messages: its remittances and the notes on it.
      prisma.remittanceNotice.updateMany({ where: { chatId: row.id }, data: { chatId: first.id } }),
      prisma.inboxChatNote.updateMany({ where: { chatKey: `teller:${row.id}` }, data: { chatKey: `teller:${first.id}` } }),
      prisma.tellerChat.delete({ where: { id: row.id } }),
    ]);
    // How each person kept it — pinned, labelled — moves too, unless they keep the other already.
    const marks = await prisma.inboxChatMark.findMany({ where: { chatKey: `teller:${row.id}` }, select: { id: true, ownerId: true } });
    for (const mark of marks) {
      const has = await prisma.inboxChatMark.findFirst({ where: { ownerId: mark.ownerId, chatKey: `teller:${first.id}` }, select: { id: true } });
      if (has) await prisma.inboxChatMark.delete({ where: { id: mark.id } }).catch(() => undefined);
      else await prisma.inboxChatMark.update({ where: { id: mark.id }, data: { chatKey: `teller:${first.id}` } }).catch(() => undefined);
    }
  }
}

/** Why a download failed, down to the network's own word, which «fetch failed» hides. */
function failureOf(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const cause = (error as { cause?: { code?: unknown; message?: unknown } }).cause;
  const status = (error as { output?: { statusCode?: unknown } }).output?.statusCode;
  return [
    error.message,
    status ? `status ${String(status)}` : '',
    cause?.code ? String(cause.code) : '',
    typeof cause?.message === 'string' ? cause.message : '',
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 240);
}

/** The server a file's address points to, and nothing of the rest. */
function hostOf(url: string | null | undefined): string | null {
  try {
    return url ? new URL(url).host : null;
  } catch {
    return 'unreadable';
  }
}

/** A file in a message the teller's number received, kept for the conversation; null for none. */
async function keepIncomingMedia(
  message: Parameters<typeof downloadMediaMessage>[0],
  content: NonNullable<ReturnType<typeof normalizeMessageContent>>,
  sock: WASocket,
  ownerId: string,
) {
  const file =
    content.imageMessage ??
    content.videoMessage ??
    content.audioMessage ??
    content.documentMessage ??
    content.stickerMessage ??
    null;
  if (!file || Number(file.fileLength ?? 0) > MAX_KEPT_MEDIA) return null;
  /*
   * Fetched, and fetched again: a group's photo is not always on WhatsApp's
   * servers the moment its message arrives, and a connection drops. A file
   * that will not come is named in the log, so its cause can be found.
   */
  let data: Buffer | null = null;
  const reasons: string[] = [];
  for (const wait of [0, 1_000, 3_000]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    data = (await downloadMediaMessage(
      message,
      'buffer',
      {},
      { logger: quiet as never, reuploadRequest: sock.updateMediaMessage },
    ).catch((error: unknown) => {
      reasons.push(failureOf(error));
      return null;
    })) as Buffer | null;
    if (data && data.length > 0) break;
  }
  if (!data || data.length === 0) {
    // What the file was and where it was looked for, without the address itself, which carries its keys.
    log.warn('A file in a teller message could not be fetched', {
      kind: content.imageMessage ? 'image' : content.videoMessage ? 'video' : content.audioMessage ? 'audio' : content.stickerMessage ? 'sticker' : 'document',
      group: Boolean(message.key?.remoteJid?.endsWith('@g.us')),
      fromMe: Boolean(message.key?.fromMe),
      mimeType: file.mimetype ?? null,
      size: Number(file.fileLength ?? 0),
      host: hostOf(file.url),
      hasDirectPath: Boolean(file.directPath),
      hasKey: Boolean(file.mediaKey?.length),
      reasons: [...new Set(reasons)],
    });
    return null;
  }
  const kept = await keepMedia(
    {
      bytes: data,
      mimeType: file.mimetype ?? (content.stickerMessage ? 'image/webp' : 'application/octet-stream'),
      fileName: content.documentMessage?.fileName ?? null,
    },
    ownerId,
  );
  // A sticker is drawn as WhatsApp draws one: on its own, without a bubble.
  return kept && content.stickerMessage ? { ...kept, kind: 'sticker' as MediaKind } : kept;
}

/**
 * What WhatsApp sends without words or a file, said in words the screen draws
 * as WhatsApp would: a place as a map link, a contact as its name and number.
 */
function spokenContent(content: NonNullable<ReturnType<typeof normalizeMessageContent>>): string | null {
  const place = content.locationMessage ?? content.liveLocationMessage;
  if (place?.degreesLatitude !== undefined && place?.degreesLatitude !== null && place.degreesLongitude !== undefined && place.degreesLongitude !== null) {
    const named = 'name' in place ? [place.name, (place as { address?: string | null }).address].filter(Boolean).join(' — ') : '';
    return `📍 ${named || 'الموقع'}\nhttps://maps.google.com/?q=${place.degreesLatitude},${place.degreesLongitude}`;
  }
  const cards = content.contactMessage
    ? [content.contactMessage]
    : (content.contactsArrayMessage?.contacts ?? []);
  if (cards.length) {
    return cards
      .map((card) => {
        const vcard = card.vcard ?? '';
        const number =
          /waid=(\d+)/.exec(vcard)?.[1] ??
          /TEL[^:]*:([+\d\s-]+)/.exec(vcard)?.[1]?.replace(/[\s-]/g, '') ??
          '';
        return `👤 ${card.displayName ?? ''}${number ? `\n${number}` : ''}`.trim();
      })
      .join('\n\n');
  }
  return null;
}

/** A teller's number unlinked, or down for long: the manager told, by the teller's name. */
async function tellTellerDown(userId: string, unlinked: boolean): Promise<void> {
  const person =
    userId === OFFICE_OWNER
      ? null
      : await prisma.user.findUnique({ where: { id: userId }, select: { fullNameAr: true } }).catch(() => null);
  const who = userId === OFFICE_OWNER ? 'رقم الشركة' : `رقم التلر ${person?.fullNameAr ?? ''}`.trim();
  const { tellNumberDown, watchDown } = await import('./whatsapp.service');
  if (unlinked) tellNumberDown(`teller:${userId}`, who, true, '/manage/inbox');
  else watchDown(`teller:${userId}`, () => holderOf(userId).status === 'CONNECTED', who, '/manage/inbox');
}

/** A group's name, asked of WhatsApp once and kept. */
async function groupNameOf(holder: Holder, sock: WASocket, chat: string): Promise<string | null> {
  holder.groupNames ??= new Map();
  const known = holder.groupNames.get(chat);
  if (known) return known;
  const subject = await sock
    .groupMetadata(chat)
    .then((meta) => meta.subject?.trim() || null)
    .catch(() => null);
  if (subject) holder.groupNames.set(chat, subject);
  return subject;
}

/** What the company's number is called where it is mentioned. */
const OUR_NAME = 'رقم الشركة';

/** The names people are known by here, by their addresses: the office's record, their conversation, or what they wrote in a group under. */
export async function namesOf(ownerId: string, people: readonly { jid: string; phone: string | null }[]): Promise<Map<string, string>> {
  const jids = people.map((person) => person.jid);
  const phones = people.map((person) => person.phone).filter((phone): phone is string => Boolean(phone));
  if (jids.length === 0) return new Map();
  const [records, chats] = await Promise.all([
    customerNames(phones),
    prisma.tellerChat.findMany({
      // One kept from the staff is not named: the words are read by all of them.
      where: { ownerId, hidden: false, hiddenFrom: '', OR: [{ chat: { in: jids } }, { phone: { in: phones } }] },
      select: { chat: true, phone: true, name: true },
    }),
  ]);
  const names = new Map<string, string>();
  for (const { jid, phone } of people) {
    const chat = chats.find((row) => row.chat === jid || (phone && row.phone === phone));
    const name = shownName(phone, chat?.name, records);
    if (name) names.set(jid, name);
  }
  // Nobody's conversation: the name they go by on WhatsApp, from the last they wrote in a group.
  const unnamed = jids.filter((jid) => !names.has(jid));
  await Promise.all(
    unnamed.map(async (jid) => {
      const said = await prisma.tellerChatMessage.findFirst({
        where: { authorJid: jid, authorName: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { authorName: true },
      });
      if (said?.authorName) names.set(jid, said.authorName);
    }),
  );
  return names;
}

/** Whom a message mentions, with the names they are known by here. */
async function whoIs(ownerId: string, sock: WASocket, chat: string, mentioned: readonly string[]): Promise<Mention[]> {
  const jids = [...new Set(mentioned.map(plainJid).filter((jid): jid is string => Boolean(jid)))].slice(0, 30);
  if (jids.length === 0) return [];
  const mine = [plainJid(sock.user?.id), plainJid(sock.user?.lid)];
  const people = await Promise.all(
    jids.map(async (jid) => ({
      jid,
      phone:
        digitsOf(jid) ??
        (jid.endsWith('@lid') && !mine.includes(jid)
          ? digitsOf(await sock.signalRepository.lidMapping.getPNForLID(jid).catch(() => null))
          : null),
    })),
  );
  const names = await namesOf(ownerId, people).catch((error) => {
    log.warn('Could not name those mentioned in a group', { error, chat });
    return new Map<string, string>();
  });
  return distinct(
    people.flatMap(({ jid, phone }): Mention[] => {
      if (mine.includes(jid)) return [{ jid, name: OUR_NAME, me: true }];
      const name = mentionName(names.get(jid) ?? '') || phone;
      return name ? [{ jid, name }] : [];
    }),
  );
}

async function open(userId: string): Promise<void> {
  const holder = holderOf(userId);
  const generation = ++holder.generation;
  holder.status = 'CONNECTING';
  holder.error = null;
  const prefix = tellerSessionPrefix(userId);
  unstick(userId, generation);

  const { state, saveCreds } = await databaseAuthState(prisma, prefix);
  // The groups this teller follows, read before the first message can arrive.
  holder.followed = new Set(
    (await prisma.tellerFollowedGroup.findMany({ where: { ownerId: userId }, select: { chat: true } })).map(
      (row) => row.chat,
    ),
  );
  // As the office's numbers: the version WhatsApp Web is on now, or it refuses the link (405).
  const version = await currentWaVersion().catch(() => undefined);
  // Given up on while it waited, and begun again by another attempt: one line only.
  if (generation !== holder.generation) return;

  const sock = makeWASocket({
    auth: state,
    logger: quiet,
    browser: Browsers.ubuntu('Chrome'),
    printQRInTerminal: false,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    /*
     * A teller's own number is in their family's groups, hears every contact's
     * status, and carries years of history. None of it is a customer writing to
     * them, and decrypting it all, and keeping a key for every member of every
     * group, held up the whole server — twice now: reading every group again on
     * 2026-11-21 slowed it within the hour. It is acknowledged and dropped unread,
     * but for the few groups the teller chose to follow from the inbox.
     */
    shouldIgnoreJid: (jid) =>
      Boolean(
        (isJidGroup(jid) && !holder.followed?.has(jid)) || isJidBroadcast(jid) || isJidNewsletter(jid),
      ),
    /*
     * No history of messages at all — a teller's number carries years of it.
     * Only the two small kinds that say which hidden (@lid) number is which
     * phone, and the names: without them the library warns of unstable
     * sessions, and a customer's number stays hidden.
     */
    shouldSyncHistoryMessage: ({ syncType }) =>
      syncType === proto.HistorySync.HistorySyncType.PUSH_NAME ||
      syncType === proto.HistorySync.HistorySyncType.NON_BLOCKING_DATA,
    defaultQueryTimeoutMs: 15_000,
    ...(version ? { version } : {}),
  });
  holder.sock = sock;

  // Unacknowledged status updates stop WhatsApp delivering to the link; see the office's numbers.
  sock.ws.on('CB:status', (node: BinaryNode) => {
    void sock.sendMessageAck(node).catch(() => undefined);
  });

  // Each message handed to WhatsApp, taken or refused: in a group as in a person's conversation.
  sock.ws.on('CB:ack,class:message', (node: BinaryNode) => {
    const id = node.attrs.id;
    if (!id || generation !== holder.generation) return;
    const ack = ackOf(node.attrs);
    heardAcks.put(id, ack);
    if (ack < 0) log.warn('WhatsApp refused a message from the inbox', { code: -ack });
    void noteAck(userId, id, ack).catch(() => undefined);
  });

  // What arrives as "notify": people writing, and the teller typing on the phone.
  // What this link sends arrives as "append" and is kept when it is sent.
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (generation !== holder.generation || type !== 'notify') return;
    for (const message of messages) {
      const chat = message.key.remoteJid;
      const inGroup = Boolean(chat && isJidGroup(chat));
      if (!chat || !(inGroup || isPrivateChat(chat))) continue;
      // Delivered again after a reconnect: handled once, or the customer is answered twice.
      if (message.key.id && !firstTellerSighting(`${userId}:${chat}:${message.key.id}`)) continue;
      const sentAt = Number(message.messageTimestamp ?? 0) * 1000;
      if (sentAt > 0 && Date.now() - sentAt > STALE_AFTER_MS) continue;
      const content = normalizeMessageContent(message.message);
      // A reaction is kept on the message it is on: the customer's, or one put from the phone.
      const reacted = content?.reactionMessage;
      if (reacted?.key?.id) {
        // In a group each person's is their own, by their address.
        const who = message.key.fromMe ? 'me' : inGroup ? (plainJid(message.key.participant) ?? 'them') : 'them';
        void (async () => {
          const target = await prisma.tellerChatMessage.findFirst({
            where: { waId: reacted.key!.id!, chat: { ownerId: userId } },
            select: { id: true, reactions: true },
          });
          if (!target) return;
          await prisma.tellerChatMessage.update({
            where: { id: target.id },
            data: { reactions: withReaction(target.reactions, who, reacted.text ?? '') },
          });
        })().catch(() => undefined);
        continue;
      }
      if (!content || content.protocolMessage || content.reactionMessage) continue;
      const words =
        content.conversation ??
        content.extendedTextMessage?.text ??
        content.imageMessage?.caption ??
        content.videoMessage?.caption ??
        content.documentMessage?.caption ??
        spokenContent(content) ??
        null;
      const media = Boolean(
        content.imageMessage ??
        content.videoMessage ??
        content.audioMessage ??
        content.documentMessage ??
        content.stickerMessage,
      );
      if (!words && !media) continue;
      // A note to oneself is not a customer.
      if (!inGroup && digitsOf(chat) && digitsOf(chat) === holder.me) continue;
      const shownJid =
        [message.key.remoteJidAlt, chat].find((jid) => jid?.endsWith('@s.whatsapp.net')) ?? null;
      const fromMe = Boolean(message.key.fromMe);
      void (async () => {
        /*
         * Written under a hidden id (@lid) with no number beside it: the number
         * looked up in WhatsApp's own record of which id is which phone, so the
         * message joins the conversation the customer already has rather than
         * opening a second one under a name with no number.
         */
        const phoneJid =
          shownJid ??
          (!inGroup && chat.endsWith('@lid')
            ? await sock.signalRepository.lidMapping
                .getPNForLID(chat)
                .then((pn) => (pn && pn.includes('@s.whatsapp.net') ? pn : null))
                .catch(() => null)
            : null);
        // A photo, voice note, video, document or sticker is shown.
        let kept = media ? await keepIncomingMedia(message, content, sock, userId) : null;
        // Not fetched on the teller's number: the office's own number, in the same group, may have kept it.
        if (media && !kept && inGroup && message.key.id) {
          await new Promise((resolve) => setTimeout(resolve, 4_000));
          const seen = await prisma.groupMessage.findUnique({
            where: { chat_waId: { chat, waId: message.key.id } },
            select: { mediaId: true, mediaKind: true },
          });
          if (seen?.mediaId) {
            kept = { id: seen.mediaId, kind: (seen.mediaKind as MediaKind | null) ?? 'image' };
          }
        }
        const text = kept ? (words ?? '') : words ? (media ? `📎 ${words}` : words) : '📎';
        const mentions = inGroup ? await whoIs(userId, sock, chat, mentionedIn(message)) : [];
        await keep(userId, chat, inGroup ? null : phoneJid, fromMe, fromWhatsapp(text, mentions), {
          heard: text,
          mentions,
          authorJid: inGroup ? plainJid(message.key.participant) : null,
          mediaId: kept?.id ?? null,
          mediaKind: kept?.kind ?? null,
          waId: message.key.id ?? null,
          quotedWaId: quotedStanzaId(message),
          name: inGroup ? null : (message.pushName ?? null),
          groupName: inGroup ? await groupNameOf(holder, sock, chat) : null,
          authorName: inGroup ? (message.pushName ?? null) : null,
        });
      })().catch((error) => log.warn('Could not keep a teller message', { error }));
    }
  });

  /*
   * How far the teller's own messages got — delivered, read — as WhatsApp
   * reports it, for the ticks beside them. Only a person's conversation, and
   * only forward: a late "delivered" never undoes "read".
   */
  sock.ev.on('messages.update', (updates) => {
    if (generation !== holder.generation) return;
    for (const { key, update } of updates) {
      const status = typeof update.status === 'number' ? update.status : null;
      if (!status || status < 2 || !key.fromMe || !key.id || !key.remoteJid || isJidGroup(key.remoteJid)) continue;
      void prisma.tellerChatMessage
        .updateMany({
          where: { waId: key.id, fromMe: true, chat: { ownerId: userId }, OR: [{ ack: null }, { ack: { lt: status } }] },
          data: { ack: status },
        })
        .catch(() => undefined);
    }
  });

  sock.ev.on('creds.update', () => {
    void saveCreds().catch((error) => log.error('Could not save a teller session', { error }));
  });

  sock.ev.on('connection.update', (update) => {
    if (generation !== holder.generation) return;
    if (update.qr) {
      holder.status = 'WAITING_QR';
      holder.qr = update.qr;
      // The socket is ready to be linked: by number, ask WhatsApp once for the code to type.
      if (holder.pairPhone && !holder.pairingCode) {
        const phone = holder.pairPhone;
        void sock
          .requestPairingCode(phone)
          .then((code) => {
            if (generation === holder.generation) holder.pairingCode = code;
          })
          .catch((error) => {
            log.warn('WhatsApp gave no pairing code', { error });
            holder.error = 'pairFailed';
          });
      }
    }
    if (update.connection === 'open') {
      holder.status = 'CONNECTED';
      holder.qr = null;
      holder.pairPhone = null;
      holder.pairingCode = null;
      holder.error = null;
      holder.downSince = null;
      holder.refused = 0;
      holder.me = digitsOf(sock.user?.id ? `${sock.user.id.split(':')[0]}@s.whatsapp.net` : null);
      log.info('A teller linked a number');
    }
    if (update.connection === 'close') {
      const code = (
        update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
      )?.output?.statusCode;
      // Why WhatsApp closed it, told once a minute while it keeps closing the same way.
      const why = String(code ?? 'none');
      if (!holder.toldClose || holder.toldClose.code !== why || Date.now() - holder.toldClose.at > 60_000) {
        holder.toldClose = { code: why, at: Date.now() };
        log.warn('WhatsApp closed the connection', {
          number: userId === OFFICE_OWNER ? 'company' : 'teller',
          code: code ?? null,
          reason: (update.lastDisconnect?.error as Error | undefined)?.message?.slice(0, 160) ?? null,
        });
      }
      holder.downSince ??= Date.now();
      holder.sock = null;
      holder.qr = null;
      // No longer open, whatever is decided next: "connected" with no socket stops every reconnect.
      holder.status = 'CONNECTING';
      if (code === DisconnectReason.loggedOut) {
        holder.status = 'OFF';
        holder.me = null;
        holder.error = 'loggedOut';
        void clearSession(prisma, prefix).catch(() => undefined);
        log.warn('A teller number was unlinked from the phone');
        void tellTellerDown(userId, true);
        return;
      }
      if (code === DisconnectReason.restartRequired) {
        void open(userId).catch((error) => fail(userId, error));
        return;
      }
      const replaced = code === DisconnectReason.connectionReplaced;
      // Refused by WhatsApp itself: asked again less and less often, and the manager told why, once.
      const refused = code === REFUSED_CODE;
      holder.refused = refused ? (holder.refused ?? 0) + 1 : 0;
      if (refused && holder.refused === 1) {
        log.warn('WhatsApp refused the number; asking again less often', { number: userId === OFFICE_OWNER ? 'company' : 'teller' });
        void import('./whatsapp.service').then(({ tellNumberRefused }) =>
          tellNumberRefused(`teller:${userId}`, userId === OFFICE_OWNER ? 'رقم الشركة' : 'رقم التلر', '/manage/inbox'),
        );
      }
      void tellTellerDown(userId, false);
      void hasSession(prisma, prefix).then((linked) => {
        if (generation !== holder.generation) return;
        if (!linked) {
          holder.status = 'OFF';
          holder.error = 'qrExpired';
          holder.downSince = null;
          return;
        }
        holder.status = 'CONNECTING';
        if (refused) holder.error = 'refused';
        holder.retry = setTimeout(
          () => {
            holder.retry = null;
            void open(userId).catch((error) => fail(userId, error));
          },
          refused ? refusedWait(holder.refused ?? 1) : replaced ? REPLACED_WAIT_MS : 5_000,
        );
      }).catch((error) => {
        // The database not answering as the line dropped: tried again as any failure is.
        if (generation === holder.generation) fail(userId, error);
      });
    }
  });
}

/**
 * A teller's number that would not open — a database blip at a deploy, the
 * line refusing for a moment — tried again in a minute while it is still
 * linked, as the office's numbers are, instead of left off until the teller
 * links it again. The teller and the manager are told if it stays down.
 */
/**
 * The messages each teller's number was told of lately. WhatsApp sends again
 * what it is not sure arrived — after a reconnect most of all — and each copy
 * would be kept, counted unread and answered. On globalThis, as the office's
 * numbers' rings are, and bounded.
 */
const tellerSeen: Set<string> = ((globalThis as { __ifmsTellerSeen?: Set<string> }).__ifmsTellerSeen ??= new Set());

function firstTellerSighting(key: string): boolean {
  if (tellerSeen.has(key)) return false;
  tellerSeen.add(key);
  if (tellerSeen.size > 3000) tellerSeen.delete(tellerSeen.values().next().value!);
  return true;
}

/**
 * An attempt that neither opens nor closes — the line gone quiet half way, the
 * database not answering — would leave the number "connecting" for good, since
 * only a close starts the next one. Given up on, and begun again.
 */
function unstick(userId: string, generation: number): void {
  setTimeout(() => {
    const holder = holderOf(userId);
    if (generation !== holder.generation || holder.status !== 'CONNECTING' || holder.retry) return;
    log.warn('A connection got no answer; trying again', { number: userId === OFFICE_OWNER ? 'company' : 'teller' });
    holder.downSince ??= Date.now();
    const old = holder.sock;
    holder.sock = null;
    // What the old attempt still says is not listened to from here.
    holder.generation += 1;
    try {
      old?.end(undefined);
    } catch {
      // Closed already.
    }
    void open(userId).catch((error) => fail(userId, error));
  }, STUCK_AFTER_MS).unref?.();
}

/** Minutes the company's number has been off the line, or null while it is up or not linked. */
export function companyNumberDown(minutes = 10): number | null {
  const since = holders.get(OFFICE_OWNER)?.downSince;
  if (!since) return null;
  const down = Math.floor((Date.now() - since) / 60_000);
  return down >= minutes ? down : null;
}

/** The company number unlinked from the phone: it needs linking again, not waiting for. */
export function companyNumberUnlinked(): boolean {
  const holder = holders.get(OFFICE_OWNER);
  return holder?.status === 'OFF' && holder.error === 'loggedOut';
}

function fail(userId: string, error: unknown) {
  const holder = holderOf(userId);
  holder.downSince ??= Date.now();
  holder.status = 'OFF';
  holder.error = 'failed';
  log.error('A teller number could not connect', { error });
  void tellTellerDown(userId, false);
  const generation = holder.generation;
  const again = () => {
    if (generation !== holder.generation || holder.retry || holder.status !== 'OFF') return;
    holder.status = 'CONNECTING';
    holder.retry = setTimeout(() => {
      holder.retry = null;
      void open(userId).catch((next) => fail(userId, next));
    }, 60_000);
  };
  void hasSession(prisma, tellerSessionPrefix(userId))
    .then((linked) => {
      if (linked) again();
    })
    // Not known whether it is still linked: tried again all the same, rather than left off.
    .catch(again);
}

export interface TellerLink {
  status: Status;
  qrImage: string | null;
  /** The code to type on the phone, when linking by number. */
  pairingCode: string | null;
  number: string | null;
  error: string | null;
}

export async function linkOf(userId: string): Promise<TellerLink> {
  const holder = holderOf(userId);
  // Linked, and not brought back on yet after a restart: on its way, not unlinked.
  const starting =
    userId === OFFICE_OWNER &&
    holder.status === 'OFF' &&
    !holder.error &&
    !globalForTellers.__ifmsTellersResumed &&
    (await hasSession(prisma, tellerSessionPrefix(userId)).catch(() => true));
  return {
    // Read again: the number may have come on while its session was looked for.
    status: starting && holder.status === 'OFF' ? 'CONNECTING' : holder.status,
    qrImage:
      holder.qr && !holder.pairPhone
        ? await QRCode.toDataURL(holder.qr, { margin: 1, width: 280 })
        : null,
    pairingCode: holder.pairingCode,
    number: holder.me,
    error: holder.error,
  };
}

/** Starts linking: a QR to scan, or the number back on when it is linked already. */
export async function startLink(userId: string, typedPhone?: string): Promise<TellerLink> {
  const holder = holderOf(userId);
  // By number: on a phone the QR is on the screen that would have to scan it.
  if (typedPhone !== undefined) {
    const candidates = candidateNumbers(typedPhone);
    if (candidates.length !== 1) {
      throw errors.precondition(
        'Write the number with its country code',
        'errors.tellerPairNeedsCode',
      );
    }
    if (holder.status !== 'CONNECTED') {
      // A QR already waiting is dropped, so the link starts again asking for a code.
      if (holder.sock) holder.sock.end(undefined);
      holder.generation += 1;
      Object.assign(holder, { sock: null, status: 'OFF', qr: null });
    }
    holder.pairPhone = candidates[0]!;
    holder.pairingCode = null;
  } else {
    holder.pairPhone = null;
    holder.pairingCode = null;
  }
  if (holder.status === 'OFF') {
    if (holder.retry) clearTimeout(holder.retry);
    holder.retry = null;
    await open(userId).catch((error) => fail(userId, error));
  }
  return linkOf(userId);
}

/** Unlinks the teller's number: off the phone's linked devices, and its keys gone. */
export async function unlink(userId: string): Promise<TellerLink> {
  const holder = holderOf(userId);
  holder.generation += 1;
  if (holder.retry) clearTimeout(holder.retry);
  holder.retry = null;
  const sock = holder.sock;
  Object.assign(holder, { sock: null, status: 'OFF', qr: null, me: null, error: null, downSince: null });
  if (sock) await sock.logout().catch(() => sock.end(undefined));
  await clearSession(prisma, tellerSessionPrefix(userId));
  return linkOf(userId);
}

/** The people whose own number is still linked here, the company's aside. */
async function linkedTellers(): Promise<string[]> {
  const rows = await prisma.whatsappAuth.findMany({
    where: { key: { startsWith: TELLER_SESSION_PREFIX, endsWith: ':creds' } },
    select: { key: true },
  });
  const ids: string[] = [];
  for (const { key } of rows) {
    const userId = key.slice(TELLER_SESSION_PREFIX.length, -':creds'.length);
    if (userId && userId !== OFFICE_OWNER && (await hasSession(prisma, tellerSessionPrefix(userId)))) ids.push(userId);
  }
  return ids;
}

/**
 * Once, while the company's number is not kept yet: the tellers' numbers were
 * all the company's own, so the busiest of them linked becomes it — its link,
 * conversations, notices, files and followed groups moved over, not copied —
 * and nobody links again. The others are left as they are, kept and read by
 * the manager, no longer brought up: one number, one link.
 */
async function adoptOfficeNumber(): Promise<void> {
  if (await hasSession(prisma, tellerSessionPrefix(OFFICE_OWNER))) return;
  if (await prisma.tellerChat.findFirst({ where: { ownerId: OFFICE_OWNER }, select: { id: true } })) return;
  const candidates = await linkedTellers();
  if (candidates.length === 0) return;
  const latest = await prisma.tellerChat.groupBy({
    by: ['ownerId'],
    where: { ownerId: { in: candidates } },
    _max: { lastMessageAt: true },
  });
  const chosen =
    [...latest].sort((a, b) => (b._max.lastMessageAt?.getTime() ?? 0) - (a._max.lastMessageAt?.getTime() ?? 0))[0]
      ?.ownerId ?? candidates[0]!;
  const from = tellerSessionPrefix(chosen);
  const to = tellerSessionPrefix(OFFICE_OWNER);
  await prisma.$transaction([
    // Renamed in place: the keys are many and are the link itself.
    prisma.$executeRaw`UPDATE whatsapp_auth SET "key" = CAST(${to} AS TEXT) || substr("key", CAST(${from.length + 1} AS INTEGER)) WHERE "key" LIKE ${`${from}%`}`,
    prisma.tellerChat.updateMany({ where: { ownerId: chosen }, data: { ownerId: OFFICE_OWNER } }),
    prisma.tellerFollowedGroup.updateMany({ where: { ownerId: chosen }, data: { ownerId: OFFICE_OWNER } }),
    prisma.remittanceNotice.updateMany({ where: { ownerId: chosen }, data: { ownerId: OFFICE_OWNER } }),
    prisma.chatImage.updateMany({ where: { ownerId: chosen }, data: { ownerId: OFFICE_OWNER } }),
  ]);
  // Taking notices in by itself followed that number: it follows the company's now.
  const intake = await prisma.systemSetting.findUnique({ where: { key: 'remittance.autoIntake' } }).catch(() => null);
  if (intake) {
    try {
      const value = JSON.parse(intake.value) as { numbers?: unknown };
      if (Array.isArray(value.numbers) && value.numbers.length > 0) {
        value.numbers = [OFFICE_OWNER];
        await prisma.systemSetting.update({ where: { key: intake.key }, data: { value: JSON.stringify(value) } });
        settings.invalidateSettingsCache();
      }
    } catch (error) {
      log.warn('Could not move taking notices in to the company number', { error });
    }
  }
  log.info('A teller number became the company number', { others: candidates.length - 1 });
}

/** At server start: the company's number back on — the only one brought up. */
export async function resumeTellerNumbers(): Promise<void> {
  await adoptOfficeNumber().catch((error) => log.error('Could not make the company number', { error }));
  try {
    if (holderOf(OFFICE_OWNER).status !== 'OFF') return;
    await mergeTwins(OFFICE_OWNER).catch((error) => log.warn('Could not merge conversations', { error }));
    if (!(await hasSession(prisma, tellerSessionPrefix(OFFICE_OWNER)))) return;
    await open(OFFICE_OWNER);
  } catch (error) {
    // The database not answering as the server starts, too: tried again, rather than left off until the next restart.
    fail(OFFICE_OWNER, error);
  } finally {
    globalForTellers.__ifmsTellersResumed = true;
  }
}

export function socketOf(userId: string): WASocket {
  const holder = holderOf(userId);
  if (holder.status !== 'CONNECTED' || !holder.sock) {
    throw errors.precondition('Your number is not linked', 'errors.tellerNumberNotLinked');
  }
  return holder.sock;
}

// ---------------------------------------------------------------------------
// The teller's conversations
// ---------------------------------------------------------------------------

export async function listChats(ownerId: string, reader: Reader) {
  const rows = await prisma.tellerChat.findMany({
    where: { ownerId, ...shownTo(reader) },
    orderBy: { lastMessageAt: 'desc' },
    take: 200,
  });
  const [lasts, records] = await Promise.all([
    lastTellerMessages(rows.map((row) => row.id)),
    customerNames(rows.map((row) => row.phone)),
  ]);
  return rows.map((row) => {
    const last = lasts.get(row.id);
    // A group's talk is not a customer waiting on an answer.
    const awaiting = last && !row.chat.endsWith('@g.us') ? !last.fromMe : false;
    return {
    id: row.id,
    /** WhatsApp's address for it: a person's, to send a notice to for checking. */
    chat: row.chat,
    phone: row.phone,
    name: shownName(row.phone, row.name, records),
    unread: row.unread,
    lastMessageAt: row.lastMessageAt,
    lastText: last?.deletedAt
      ? '🚫'
      : last?.text || mediaMark(last?.mediaKind, last?.imageId),
    group: row.chat.endsWith('@g.us'),
    /** In a group: who wrote the last of it, and how many unread mention this number. */
    lastAuthor: last && !last.fromMe && row.chat.endsWith('@g.us') ? (last.authorName ?? null) : null,
    mentioned: row.mentioned,
    /** The last message was ours, and how far it got: the list shows its ticks. */
    lastFromMe: Boolean(last?.fromMe),
    lastAck: last?.fromMe ? (last.ack ?? null) : null,
    awaiting,
    status: row.status as ChatStatus,
    /** Kept from the staff by the manager, or from those named: told only to who sees the hidden. */
    ...(seesHidden(reader) ? { hidden: row.hidden || row.hiddenFrom !== '', hiddenFrom: peopleOf(row.hiddenFrom) } : {}),
    /** Since when the customer has waited for an answer, when they have. */
    waitingSince: waitingSinceOf({ waitingSince: row.waitingSince, awaiting, lastMessageAt: row.lastMessageAt }),
    };
  });
}

/** Where the teller puts one of their conversations: open, waiting on the customer, done. */
export async function setChatStatus(ownerId: string, id: string, status: ChatStatus) {
  const row = await prisma.tellerChat.findFirst({ where: { id, ownerId }, select: { id: true, status: true } });
  if (!row) throw errors.notFound('TellerChat', id);
  // Put aside by the teller: the wait so far is no longer counted; the customer's next word starts it again.
  await prisma.tellerChat.update({ where: { id: row.id }, data: { status, ...(status !== 'OPEN' ? { waitingSince: null } : {}) } });
  return { id: row.id, status, changed: row.status !== status };
}

const SEARCH_HITS = 40;

/**
 * Words looked for in every message of the teller's own conversations, the
 * newest first: an amount, a name, a remittance number said weeks ago.
 */
export async function searchMessages(ownerId: string, typed: string, reader: Reader) {
  const term = typed.trim().slice(0, 80);
  if (term.length < 2) return [];
  const rows = await prisma.tellerChatMessage.findMany({
    where: { chat: { ownerId, ...shownTo(reader) }, deletedAt: null, ...wordsIn(term, [(filter) => ({ text: filter })]) },
    orderBy: { createdAt: 'desc' },
    take: SEARCH_HITS,
    select: {
      id: true,
      text: true,
      fromMe: true,
      createdAt: true,
      chat: { select: { id: true, phone: true, name: true, chat: true } },
    },
  });
  const records = await customerNames(rows.map((row) => row.chat.phone));
  return rows.map((row) => ({
    messageId: row.id,
    chatId: row.chat.id,
    phone: row.chat.phone,
    name: shownName(row.chat.phone, row.chat.name, records),
    group: row.chat.chat.endsWith('@g.us'),
    fromMe: row.fromMe,
    text: snippetAround(row.text, term),
    createdAt: row.createdAt,
  }));
}

/**
 * Whose numbers have conversations, for the manager watching them: each
 * person, how many conversations and how many unread, the busiest first.
 */
export async function watchedNumbers() {
  const owners = await prisma.tellerChat.groupBy({
    by: ['ownerId'],
    _count: { _all: true },
    _sum: { unread: true },
    _max: { lastMessageAt: true },
  });
  const people = await prisma.user.findMany({
    where: { id: { in: owners.map((owner) => owner.ownerId) } },
    select: { id: true, fullNameAr: true, fullNameEn: true },
  });
  return owners
    .map((owner) => {
      const person = people.find((entry) => entry.id === owner.ownerId);
      return {
        id: owner.ownerId,
        nameAr: owner.ownerId === OFFICE_OWNER ? 'رقم الشركة' : (person?.fullNameAr ?? '—'),
        nameEn: owner.ownerId === OFFICE_OWNER ? 'Company number' : (person?.fullNameEn ?? '—'),
        chats: owner._count._all,
        unread: owner._sum.unread ?? 0,
        lastMessageAt: owner._max.lastMessageAt,
      };
    })
    .sort((a, b) => (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0));
}

/**
 * Every group the teller's number is in — read from WhatsApp as names alone,
 * which costs nothing — and which of them the teller follows.
 */
export async function numberGroups(userId: string) {
  const sock = socketOf(userId);
  const holder = holderOf(userId);
  const all = await sock.groupFetchAllParticipating().catch((error) => {
    log.warn('Could not read a teller number’s groups', { error });
    throw errors.precondition('WhatsApp did not answer', 'errors.tellerSendFailed');
  });
  holder.groupNames ??= new Map();
  const groups = Object.values(all).map((group) => {
    if (group.subject) holder.groupNames!.set(group.id, group.subject);
    return {
      chat: group.id,
      name: group.subject?.trim() || group.id,
      size: group.participants?.length ?? 0,
      followed: holder.followed?.has(group.id) ?? false,
    };
  });
  return groups.sort((a, b) => Number(b.followed) - Number(a.followed) || a.name.localeCompare(b.name, 'ar'));
}

/**
 * Follows one of the number's groups, or stops: followed, what is written in it
 * from now on reaches the inbox and is answered from there. Returns the
 * group's conversation, made at once so it can be opened before anyone writes.
 */
export async function followGroup(userId: string, chat: string, follow: boolean) {
  if (!chat.endsWith('@g.us')) throw errors.validation([{ path: 'chat', message: 'Not a group' }]);
  const holder = holderOf(userId);
  holder.followed ??= new Set();
  if (!follow) {
    await prisma.tellerFollowedGroup.deleteMany({ where: { ownerId: userId, chat } });
    holder.followed.delete(chat);
    return { id: null };
  }
  const sock = socketOf(userId);
  const name = (await groupNameOf(holder, sock, chat)) ?? null;
  await prisma.tellerFollowedGroup.upsert({
    where: { ownerId_chat: { ownerId: userId, chat } },
    create: { ownerId: userId, chat, name },
    update: { name },
  });
  holder.followed.add(chat);
  const existing = await prisma.tellerChat.findFirst({ where: { ownerId: userId, chat }, select: { id: true } });
  const row =
    existing ??
    (await prisma.tellerChat.create({
      data: { ownerId: userId, chat, phone: null, name, unread: 0 },
      select: { id: true },
    }));
  return { id: row.id };
}

/** How many of their customers' messages the teller has not opened. */
export async function unreadCount(ownerId: string, reader: Reader): Promise<number> {
  const total = await prisma.tellerChat.aggregate({
    where: { ownerId, ...shownTo(reader), NOT: { chat: { endsWith: '@g.us' } } },
    _sum: { unread: true },
  });
  return total._sum.unread ?? 0;
}

/** The customers waiting on an answer this long or longer, for whoever watches over the replies. */
export async function waitingLong(ownerId: string, minutes: number, reader: Reader) {
  const rows = await prisma.tellerChat.findMany({
    where: {
      ownerId,
      ...shownTo(reader),
      status: 'OPEN',
      waitingSince: { lte: new Date(Date.now() - minutes * 60_000) },
      NOT: { chat: { endsWith: '@g.us' } },
    },
    orderBy: { waitingSince: 'desc' },
    take: 50,
    select: { id: true, phone: true, name: true, waitingSince: true },
  });
  const records = await customerNames(rows.map((row) => row.phone));
  return rows.map((row) => ({
    // The wait itself: answered and waiting again, it is another.
    key: `${row.id}:${row.waitingSince!.getTime()}`,
    name: shownName(row.phone, row.name, records),
    phone: row.phone,
  }));
}

export async function readChat(ownerId: string, id: string, options: { watching?: boolean } = {}) {
  const row = await prisma.tellerChat.findFirst({
    where: { id, ownerId },
    include: { messages: { orderBy: { createdAt: 'desc' }, take: 300 } },
  });
  // Another teller's conversation is not found, rather than forbidden: it is not theirs to know of.
  if (!row) throw errors.notFound('TellerChat', id);
  // Read by the manager watching, it is still unread for the teller whose customer wrote.
  if ((row.unread > 0 || row.mentioned > 0) && !options.watching) {
    await prisma.tellerChat.update({ where: { id: row.id }, data: { unread: 0, mentioned: 0 } });
  }
  const group = row.chat.endsWith('@g.us');
  // The first not read yet, the newest coming first: the screen draws its line above it.
  const newFrom = row.unread > 0 ? (row.messages.filter((message) => !message.fromMe).slice(0, row.unread).at(-1)?.id ?? null) : null;
  const files = row.messages.flatMap((message) => (message.mediaKind === 'document' && message.imageId && !message.deletedAt ? [message.imageId] : []));
  const fileNames = files.length
    ? new Map((await prisma.chatImage.findMany({ where: { id: { in: files } }, select: { id: true, fileName: true } })).map((file) => [file.id, file.fileName]))
    : new Map<string, string | null>();
  const records = await customerNames([row.phone]);
  const now = Date.now();
  return {
    id: row.id,
    phone: row.phone,
    name: shownName(row.phone, row.name, records),
    group,
    newFrom,
    messages: row.messages.reverse().map((message) => {
      const kind = message.mediaKind ?? (message.imageId ? 'image' : null);
      const deleted = Boolean(message.deletedAt);
      return {
        id: message.id,
        role: message.fromMe ? ('staff' as const) : ('customer' as const),
        text: deleted ? '' : message.text,
        imageId: deleted ? null : message.imageId,
        mediaKind: deleted ? null : kind,
        fileName: deleted || !message.imageId ? null : (fileNames.get(message.imageId) ?? null),
        quotedId: message.quotedId,
        quotable: Boolean(message.waId) && !deleted,
        authorName: message.authorName ?? null,
        authorJid: message.authorJid,
        mentions: deleted ? [] : readMentions(message.mentions),
        ack: message.fromMe ? (message.ack ?? null) : null,
        reactions: reactionsOf(message.reactions),
        // In a group WhatsApp asks whose message it is: one kept before that was written down takes none.
        reactable: Boolean(message.waId) && !deleted && (!group || message.fromMe || Boolean(message.authorJid)),
        createdAt: message.createdAt,
        edited: Boolean(message.editedAt),
        deleted,
        ...changesAllowed(
          {
            ours: message.fromMe,
            waId: message.waId,
            mediaKind: kind,
            deletedAt: message.deletedAt,
            createdAt: message.createdAt,
          },
          now,
        ),
      };
    }),
  };
}

/**
 * An answer from the teller's number; with a photo, the words go under it. Given
 * a message of the conversation, the answer quotes it.
 */
export async function answer(
  ownerId: string,
  id: string,
  text: string,
  photo?: string,
  quoteId?: string,
  by?: StaffMember | null,
  more: { mentions?: Mention[]; file?: { name: string; data: string } } = {},
) {
  const words = text.trim().slice(0, MAX_TEXT);
  const image = photo ? readyImage(photo) : null;
  const file = more.file && !image ? readFile(more.file.name, Buffer.from(more.file.data, 'base64')) : null;
  if (typeof file === 'string') throw errors.precondition('Not a file that can be sent', file);
  if (!words && !image && !file) throw errors.validation([{ path: 'text', message: 'Write the answer' }]);
  const row = await prisma.tellerChat.findFirst({ where: { id, ownerId } });
  if (!row) throw errors.notFound('TellerChat', id);
  const target = quoteId
    ? await prisma.tellerChatMessage.findFirst({
        where: { id: quoteId, chatId: row.id, waId: { not: null } },
        select: { waId: true, fromMe: true, text: true, authorJid: true },
      })
    : null;
  const quoted = target?.waId ? quoteOf(row.chat, target.waId, target.fromMe, target.text, target.authorJid) : null;
  const sock = socketOf(ownerId);
  const out = toWhatsapp(words, row.chat.endsWith('@g.us') ? (more.mentions ?? []) : []);
  const mentions = out.jids.length ? { mentions: out.jids } : {};
  let waId: string | null = null;
  try {
    const sent = await sock.sendMessage(
      row.chat,
      image
        ? { image: image.bytes, mimetype: image.mimeType, caption: out.text, ...mentions }
        : file
          ? { document: Buffer.from(file.bytes), mimetype: file.mimeType, fileName: file.fileName, ...(out.text ? { caption: out.text } : {}), ...mentions }
          : { text: out.text, ...mentions },
      quoted ? { quoted } : undefined,
    );
    waId = sent?.key.id ?? null;
  } catch (error) {
    log.warn('A teller message was not sent', { error });
    throw errors.precondition('WhatsApp did not take the message', 'errors.tellerSendFailed');
  }
  const imageId = image ? await keepImage(image, ownerId) : file ? ((await keepMedia({ ...file, bytes: Buffer.from(file.bytes) }, ownerId))?.id ?? null) : null;
  await keep(ownerId, row.chat, row.phone ? `${row.phone}@s.whatsapp.net` : null, true, words, {
    mediaId: imageId,
    mediaKind: imageId ? (file ? 'document' : 'image') : null,
    mentions: out.kept,
    waId,
    ack: ON_ITS_WAY,
    quotedWaId: target?.waId ?? null,
    staff: by ?? null,
  });
  // With the id WhatsApp gave it: the caller that must find this very message does so by it, not by its words.
  return { ...(await readChat(ownerId, id)), sentWaId: waId };
}

/**
 * A voice note recorded in the inbox, sent from the teller's number as one
 * recorded on the phone is: the green note with the waveform, played on the
 * customer's phone whatever it is.
 */
export async function answerVoice(
  ownerId: string,
  id: string,
  recording: Buffer,
  quoteId?: string,
  by?: StaffMember | null,
) {
  const row = await prisma.tellerChat.findFirst({ where: { id, ownerId } });
  if (!row) throw errors.notFound('TellerChat', id);
  const voice = await toVoiceNote(recording);
  const target = quoteId
    ? await prisma.tellerChatMessage.findFirst({
        where: { id: quoteId, chatId: row.id, waId: { not: null } },
        select: { waId: true, fromMe: true, text: true, authorJid: true },
      })
    : null;
  const quoted = target?.waId ? quoteOf(row.chat, target.waId, target.fromMe, target.text, target.authorJid) : null;
  let waId: string | null = null;
  try {
    const sent = await socketOf(ownerId).sendMessage(
      row.chat,
      { audio: voice, mimetype: 'audio/ogg; codecs=opus', ptt: true },
      quoted ? { quoted } : undefined,
    );
    waId = sent?.key.id ?? null;
  } catch (error) {
    log.warn('A teller voice note was not sent', { error });
    throw errors.precondition('WhatsApp did not take the message', 'errors.tellerSendFailed');
  }
  const kept = await keepMedia({ bytes: voice, mimeType: 'audio/ogg' }, ownerId);
  await keep(ownerId, row.chat, row.phone ? `${row.phone}@s.whatsapp.net` : null, true, '', {
    mediaId: kept?.id ?? null,
    mediaKind: kept ? 'audio' : null,
    waId,
    ack: ON_ITS_WAY,
    quotedWaId: target?.waId ?? null,
    staff: by ?? null,
  });
  return readChat(ownerId, id);
}

/** A message the teller sent, edited or deleted for the customer too, as on the office's number. */
export async function changeMine(
  ownerId: string,
  id: string,
  messageId: string,
  change: { text: string } | { delete: true },
) {
  const row = await prisma.tellerChat.findFirst({ where: { id, ownerId } });
  if (!row) throw errors.notFound('TellerChat', id);
  const message = await prisma.tellerChatMessage.findFirst({
    where: { id: messageId, chatId: row.id },
  });
  if (!message) throw errors.notFound('TellerChatMessage', messageId);
  const words = 'text' in change ? change.text.trim().slice(0, MAX_TEXT) : '';
  if ('text' in change && !words) {
    throw errors.validation([{ path: 'text', message: 'Write the message' }]);
  }
  const refusal = changeRefusal(
    {
      ours: message.fromMe,
      waId: message.waId,
      mediaKind: message.mediaKind ?? (message.imageId ? 'image' : null),
      deletedAt: message.deletedAt,
      createdAt: message.createdAt,
    },
    'text' in change ? 'edit' : 'delete',
  );
  if (refusal) throw errors.precondition('This message cannot be changed', refusal);

  const key = { remoteJid: row.chat, fromMe: true, id: message.waId! };
  // Whom it mentioned, it still does, where their names were left in the words.
  const out = toWhatsapp(words, readMentions(message.mentions));
  try {
    await socketOf(ownerId).sendMessage(
      row.chat,
      'text' in change ? { text: out.text, edit: key, ...(out.jids.length ? { mentions: out.jids } : {}) } : { delete: key },
    );
  } catch (error) {
    log.warn('A teller message was not changed', { error });
    throw errors.precondition('WhatsApp did not take the change', 'errors.tellerSendFailed');
  }
  await prisma.tellerChatMessage.update({
    where: { id: message.id },
    data: 'text' in change ? { text: words, mentions: writeMentions(out.kept), editedAt: new Date() } : { deletedAt: new Date() },
  });
  return readChat(ownerId, id);
}

/**
 * A reaction put on a message of the conversation from the inbox, or taken off
 * (an empty emoji), as tapping one in WhatsApp does — the customer sees it.
 */
export async function reactMine(ownerId: string, id: string, messageId: string, emoji: string) {
  const row = await prisma.tellerChat.findFirst({ where: { id, ownerId } });
  if (!row) throw errors.notFound('TellerChat', id);
  const message = await prisma.tellerChatMessage.findFirst({ where: { id: messageId, chatId: row.id } });
  if (!message?.waId || message.deletedAt) throw errors.notFound('TellerChatMessage', messageId);
  // In a group WhatsApp finds a message by who wrote it as well.
  const author = row.chat.endsWith('@g.us') && !message.fromMe ? message.authorJid : null;
  if (row.chat.endsWith('@g.us') && !message.fromMe && !author) {
    throw errors.precondition('Its writer is not known', 'errors.inboxOldMessage');
  }
  try {
    await socketOf(ownerId).sendMessage(row.chat, {
      react: {
        text: emoji,
        key: { remoteJid: row.chat, fromMe: message.fromMe, id: message.waId, ...(author ? { participant: author } : {}) },
      },
    });
  } catch (error) {
    log.warn('A teller reaction was not sent', { error });
    throw errors.precondition('WhatsApp did not take the reaction', 'errors.tellerSendFailed');
  }
  await prisma.tellerChatMessage.update({
    where: { id: message.id },
    data: { reactions: withReaction(message.reactions, 'me', emoji) },
  });
  return readChat(ownerId, id);
}

/** Writing first to a number, from the teller's own: the same daily ceiling as the office's. */
export async function startChat(
  ownerId: string,
  typedPhone: string,
  text: string,
  by: StaffMember | null,
  reader: Reader,
) {
  const words = text.trim();
  if (!words) throw errors.validation([{ path: 'text', message: 'Write the message' }]);
  const candidates = candidateNumbers(typedPhone);
  if (candidates.length === 0) {
    throw errors.precondition('That is not a phone number', 'errors.inboxBadNumber');
  }
  const sock = socketOf(ownerId);

  let jid: string | null = null;
  for (const digits of candidates) {
    const found = await sock.onWhatsApp(`${digits}@s.whatsapp.net`).catch(() => undefined);
    jid = found?.find((entry) => entry.exists)?.jid ?? null;
    if (jid) break;
  }
  if (!jid) throw errors.precondition('That number has no WhatsApp', 'errors.inboxNoWhatsapp');

  const known = await prisma.tellerChat.findFirst({
    where: { ownerId, OR: [{ chat: jid }, { phone: digitsOf(jid) }] },
    select: { id: true, chat: true, hidden: true, hiddenFrom: true },
  });
  // Kept from the staff: not written to by going round the list either.
  if (known && isHiddenTo(known, reader)) {
    throw errors.precondition('That conversation is with the manager', 'errors.inboxWithManager');
  }
  if (!known) {
    const ceiling = await settings.getNumber('whatsapp.inboxNewChatsPerDay');
    const opened = await prisma.tellerChat.count({
      where: {
        ownerId,
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        messages: { none: { fromMe: false } },
      },
    });
    if (opened >= ceiling) {
      throw errors.precondition('Too many new conversations today', 'errors.inboxDailyCeiling', {
        count: ceiling,
      });
    }
  }

  const chat = known?.chat ?? jid;
  let waId: string | null = null;
  try {
    const sent = await sock.sendMessage(chat, { text: words.slice(0, MAX_TEXT) });
    waId = sent?.key.id ?? null;
  } catch (error) {
    log.warn('A teller message was not sent', { error });
    throw errors.precondition('WhatsApp did not take the message', 'errors.tellerSendFailed');
  }
  return { id: await keep(ownerId, chat, jid, true, words, { waId, ack: ON_ITS_WAY, staff: by ?? null }) };
}
