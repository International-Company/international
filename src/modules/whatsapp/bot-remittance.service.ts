import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import { toDecimalString } from '@/core/money/money';
import * as settings from '@/modules/settings/settings.service';
import type { Actor } from '@/modules/exchange/transaction.service';
import { keepMedia } from './chat-images';
import { countryFromText, referenceKey } from './remittance-intake';
import {
  CANCEL,
  CASH,
  MISSING_WORD,
  cardCaption,
  missingOf,
  nextStep,
  parseBotRemittance,
  question,
  readAccount,
  readMethod,
  readName,
  notAnAnswer,
  type BotRemittanceSettings,
  type Step,
} from './bot-remittance';
import type { IncomingText } from './whatsapp.service';

const log = createLogger('whatsapp:bot-remittance');

/**
 * A remittance notice sent to the private number, taken in by its bot.
 *
 * The photo is read — the network, the sum, its number, the country it came
 * from — and the customer is asked, one question at a time, only what it does
 * not show: the receiver's name as written on it, the country, and how they
 * want it paid and where. Then a card goes to the requests group with the
 * photo, and the notice is on the remittance board, owned by the teller whose
 * number sends to the agents — sent to its country's group by itself when the
 * office says so, or with a tap.
 *
 * Off until switched on: until then, and for anything that is not a notice,
 * the bot answers exactly as it did. A customer who stops answering is not
 * lost: after half an hour the card goes with what they gave.
 */

export const BOT_REMITTANCE_SETTING = 'remittance.botIntake';
/** A customer who has not answered for this long: what they gave is posted as it is. */
const WAIT_MS = 30 * 60_000;
/** Past a day a request still being asked is closed, not posted. */
const STALE_MS = 24 * 60 * 60_000;
/** The prefix of a notice's conversation that came through the bot rather than a teller's number. */
export const BOT_CHAT = 'bot:';

export async function botRemittanceSettings(): Promise<BotRemittanceSettings> {
  return parseBotRemittance(await settings.get(BOT_REMITTANCE_SETTING).catch(() => ({})));
}

export async function setBotRemittanceSettings(value: unknown, actor: Actor) {
  if (!actor.permissions.includes('customers.whatsapp.monitor')) throw errors.forbidden('customers.whatsapp.monitor');
  const clean = parseBotRemittance(value);
  if (clean.enabled && (!clean.group || !clean.senderId)) {
    throw errors.validation([{ path: 'group', message: 'Choose the requests group and the sending number' }], 'اختر مجموعة الطلبات والرقم الذي يرسل للوكلاء أولاً');
  }
  await settings.set(BOT_REMITTANCE_SETTING, clean, actor);
  return clean;
}

const phoneOf = (incoming: Pick<IncomingText, 'chat' | 'senderPhone'>) =>
  [incoming.senderPhone, incoming.chat]
    .find((jid) => jid?.endsWith('@s.whatsapp.net'))
    ?.split('@')[0]!
    .split(':')[0] ?? null;

async function say(incoming: IncomingText, text: string, quote = false) {
  const { replyPrivately } = await import('./whatsapp.service');
  const store = await import('./bot-store');
  // What was written down stands: a reply WhatsApp did not take is said in the log, not answered twice.
  const waId = await replyPrivately(incoming.chat, text, quote ? incoming.message : undefined).catch((error) => {
    log.warn('The bot could not answer a remittance request', { reason: error instanceof Error ? error.message : 'unknown' });
    return null;
  });
  await store
    .recordMessage(incoming.chat, incoming.senderPhone, 'bot', text, { waId: waId ?? undefined })
    .catch(() => undefined);
}

async function channels(): Promise<string[]> {
  const { transferChannels } = await import('@/modules/exchange/machine.service');
  return transferChannels().catch(() => []);
}

/**
 * A message to the private number, offered to the remittance intake first.
 * True when it was taken — a notice's photo, or an answer to what was asked —
 * and the bot is not to answer it as well; false for everything else.
 */
export async function handleBotRemittance(incoming: IncomingText): Promise<boolean> {
  if (incoming.account !== 'private') return false;
  const chosen = await botRemittanceSettings();
  if (!chosen.enabled || !chosen.group || !chosen.senderId) return false;
  const store = await import('./bot-store');
  // A member of staff has the conversation: they answer, not the bot.
  if (await store.isPaused(incoming.chat, incoming.senderPhone).catch(() => false)) return false;

  const open = await prisma.botRemittanceRequest.findFirst({
    where: { chat: incoming.chat, status: 'COLLECTING', updatedAt: { gte: new Date(Date.now() - WAIT_MS) } },
    orderBy: { createdAt: 'desc' },
  });
  if (incoming.image) return takePhoto(incoming, chosen, open);
  if (!open) return false;
  return takeAnswer(incoming, chosen, open);
}

type Request = NonNullable<Awaited<ReturnType<typeof prisma.botRemittanceRequest.findFirst>>>;

async function takePhoto(incoming: IncomingText, chosen: BotRemittanceSettings, open: Request | null): Promise<boolean> {
  const { privateMedia } = await import('./whatsapp.service');
  const media = await privateMedia(incoming.message).catch(() => null);
  if (!media || media.kind !== 'image') return false;
  const [{ readNoticePhoto }, { routeCountries }, notices] = await Promise.all([
    import('./remittance-intake.service'),
    import('./remittance-routes.service'),
    import('./remittance-notice.service'),
  ]);
  const [countries, networks] = await Promise.all([routeCountries(), notices.noticeNetworks()]);
  const read = await readNoticePhoto({ data: media.data, mimeType: media.mimeType }, incoming.text ?? '', countries, networks).catch((error) => {
    log.warn('Could not read a photo sent to the private number', { reason: error instanceof Error ? error.message : 'unknown' });
    return null;
  });
  // Not a notice: the bot answers it as it always has.
  if (!read?.isRemittanceNotice) return false;

  const store = await import('./bot-store');
  await store.recordMessage(incoming.chat, incoming.senderPhone, 'customer', incoming.text || '📷', { waId: incoming.message.key.id ?? undefined }).catch(() => undefined);

  // The same remittance sent again: already on its way.
  const reference = referenceKey(read.reference);
  if (reference.length >= 6) {
    const before = await prisma.botRemittanceRequest.findMany({
      where: {
        chat: incoming.chat,
        status: { not: 'CANCELLED' },
        createdAt: { gte: new Date(Date.now() - 3 * 24 * 60 * 60_000) },
        // Not the one still being asked about: another screen of it is handled below, and its question asked again.
        ...(open ? { id: { not: open.id } } : {}),
      },
      select: { reference: true },
    });
    if (before.some((row) => referenceKey(row.reference) === reference)) {
      await say(incoming, 'وصلنا هذا الإشعار سابقاً ✅ وهو قيد المتابعة 🙏', true);
      return true;
    }
  }
  /*
   * A second photo while the first is still being asked about: the same
   * remittance — another screen of it — unless both carry numbers and they
   * differ. The same one goes on being asked about; another posts the first.
   */
  if (open) {
    const sameOne = !reference || !referenceKey(open.reference) || referenceKey(open.reference) === reference;
    if (sameOne) {
      const fill = {
        ...(!open.reference && read.reference ? { reference: read.reference.trim().slice(0, 40) } : {}),
        ...(!open.country && read.country?.trim() ? { country: read.country.trim().slice(0, 80) } : {}),
      };
      const draft = { name: open.name, country: open.country, method: open.method, account: open.account, ...fill };
      const next = nextStep(draft);
      await prisma.botRemittanceRequest.updateMany({ where: { id: open.id, status: 'COLLECTING' }, data: { ...fill, step: next } });
      if (next === 'DONE') {
        await postOrLater(open.id, chosen);
        await say(incoming, chosen.done);
      } else {
        await say(incoming, `وصلتنا الصورة ✅\n${question(next, await channels(), draft.method)}`, true);
      }
      return true;
    }
    await post(open.id, chosen).catch((error) => log.warn('Could not post an earlier notice', { reason: String(error) }));
  }

  const kept = await keepMedia({ bytes: media.data, mimeType: media.mimeType }, null);
  const network = read.network && networks.includes(read.network) ? read.network : null;
  const amount = read.amount && read.amount > 0 && read.amount < 10_000_000 ? BigInt(Math.round(read.amount * 100)) * 1_000_000n : null;
  const currency = read.currency && /^[A-Za-z]{3,4}$/.test(read.currency.trim()) ? read.currency.trim().toUpperCase() : null;
  const draft = { name: null, country: read.country?.trim().slice(0, 80) || null, method: null, account: null };
  const step = nextStep(draft);
  const request = await prisma.botRemittanceRequest.create({
    data: {
      chat: incoming.chat,
      phone: phoneOf(incoming),
      pushName: incoming.message.pushName?.slice(0, 80) ?? null,
      imageId: kept?.id ?? null,
      waId: incoming.message.key.id ?? null,
      network,
      amount: amount && currency ? amount : null,
      currency: amount && currency ? currency : null,
      reference: read.reference?.trim().slice(0, 40) || null,
      country: draft.country,
      step,
    },
  });
  log.info('A remittance notice came to the private number', { country: Boolean(draft.country), amount: Boolean(amount) });
  const sum = request.amount && request.currency ? ` ${toDecimalString(request.amount, 2).replace(/\.00$/, '')} ${request.currency}` : '';
  await say(incoming, `${chosen.received}${sum}\n\n${question(step, await channels(), null)}`, true);
  return true;
}

async function takeAnswer(incoming: IncomingText, chosen: BotRemittanceSettings, open: Request): Promise<boolean> {
  const answer = (incoming.text ?? '').trim();
  if (!answer) return false;
  if (!CANCEL.test(answer) && notAnAnswer(answer)) return false;
  const store = await import('./bot-store');
  await store.recordMessage(incoming.chat, incoming.senderPhone, 'customer', answer, { waId: incoming.message.key.id ?? undefined }).catch(() => undefined);

  if (CANCEL.test(answer)) {
    // Only while still being asked about: one the half-hour clock posted meanwhile is a person's now.
    await prisma.botRemittanceRequest.updateMany({ where: { id: open.id, status: 'COLLECTING' }, data: { status: 'CANCELLED' } });
    await say(incoming, 'تم إلغاء الطلب. يمكنك إرسال صورة الإشعار من جديد في أي وقت.');
    return true;
  }

  const ways = await channels();
  const step = open.step as Step;
  // Everything was answered but the posting failed: posted now, not asked an empty question.
  if (step === 'DONE') {
    await postOrLater(open.id, chosen);
    await say(incoming, chosen.done);
    return true;
  }
  let value: Partial<Pick<Request, 'name' | 'country' | 'method' | 'account'>> | null = null;
  if (step === 'NAME') {
    const name = readName(answer) ?? (open.tries >= 1 && answer.length >= 2 ? answer.slice(0, 80) : null);
    if (name) value = { name };
  } else if (step === 'COUNTRY') {
    const { routeCountries } = await import('./remittance-routes.service');
    const country = countryFromText(answer, await routeCountries()) ?? (open.tries >= 1 && answer.length >= 2 ? answer.slice(0, 40) : null);
    if (country) value = { country };
  } else if (step === 'METHOD') {
    const method = readMethod(answer, ways);
    if (method) value = { method };
  } else if (step === 'ACCOUNT') {
    // An account is digits: words are never taken for one.
    const account = readAccount(answer);
    if (account) value = { account };
  }

  if (!value) {
    // Asked three times without an answer it can use: what there is goes, and a person takes it from there.
    if (open.tries >= 2) {
      await postOrLater(open.id, chosen);
      await say(incoming, chosen.done);
      return true;
    }
    await prisma.botRemittanceRequest.updateMany({ where: { id: open.id, status: 'COLLECTING' }, data: { tries: { increment: 1 } } });
    await say(incoming, `لم أفهم الإجابة 🙏\n${question(step, ways, open.method)}`);
    return true;
  }

  const draft = { name: open.name, country: open.country, method: open.method, account: open.account, ...value };
  const next = nextStep(draft);
  // Written only while it is still being asked about: posted meanwhile by the half-hour clock, it is a person's now.
  const kept = await prisma.botRemittanceRequest.updateMany({ where: { id: open.id, status: 'COLLECTING' }, data: { ...value, step: next, tries: 0 } });
  if (kept.count !== 1) {
    await say(incoming, chosen.done);
    return true;
  }
  if (next === 'DONE') {
    await postOrLater(open.id, chosen);
    await say(incoming, chosen.done);
  } else {
    await say(incoming, question(next, ways, draft.method));
  }
  return true;
}

/** A short number for the card and the board: the same for the same request. */
export const requestNumber = (id: string) => `#R-${id.slice(-5).toUpperCase()}`;

/**
 * The request finished, or left: the notice made on the board first — so it is
 * never lost to WhatsApp failing — then the card in the requests group, then,
 * when the office says so, the notice sent on to its country's agent.
 */
async function post(requestId: string, chosen: BotRemittanceSettings): Promise<void> {
  // Taken once: a customer's last answer and the half-hour clock cannot both post it.
  const claimed = await prisma.botRemittanceRequest.updateMany({
    where: { id: requestId, status: 'COLLECTING' },
    data: { status: 'POSTED', postedAt: new Date() },
  });
  if (claimed.count !== 1) return;
  let made: Awaited<ReturnType<typeof makeNotice>>;
  try {
    made = await makeNotice(requestId, chosen);
  } catch (error) {
    await prisma.botRemittanceRequest.updateMany({ where: { id: requestId, status: 'POSTED', noticeId: null }, data: { status: 'COLLECTING', postedAt: null } }).catch(() => undefined);
    throw error;
  }
  const { request, notice, missing } = made;
  const notices = await import('./remittance-notice.service');

  const caption = cardCaption({
    number: requestNumber(request.id),
    country: request.country,
    network: notices.networkWord(request.network),
    amount: request.amount && request.currency ? `${toDecimalString(request.amount, 2).replace(/\.00$/, '')} ${request.currency}` : null,
    reference: request.reference,
    name: request.name ?? request.pushName,
    phone: request.phone,
    method: request.method,
    account: request.account,
    missing,
  });
  try {
    const { sendMedia, sendText } = await import('./whatsapp.service');
    const image = request.imageId ? await prisma.chatImage.findUnique({ where: { id: request.imageId }, select: { data: true, mimeType: true } }) : null;
    const sent = await inTime(
      image ? sendMedia(chosen.group!, { kind: 'image', data: Buffer.from(image.data), mimeType: image.mimeType }, caption) : sendText(chosen.group!, caption),
    );
    await prisma.botRemittanceRequest.update({ where: { id: request.id }, data: { groupChat: chosen.group, groupWaId: sent?.key.id ?? null } });
  } catch (error) {
    log.warn('A remittance card could not be posted in the requests group; it is on the board', {
      reason: error instanceof Error ? error.message : 'unknown',
    });
  }
  log.info('A remittance from the private number is on the board', { missing: missing.length });

  if (chosen.autoSend && request.country) {
    await inTime(sendToAgent(notice.id, null)).catch((error) =>
      log.info('A remittance from the bot was left for a person to send', { reason: error instanceof Error ? error.message : 'unknown' }),
    );
  }
}

/** WhatsApp given this long to take a send: past it the customer's next message is not kept waiting behind it. */
function inTime<T>(work: Promise<T>, ms = 45_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('WhatsApp did not answer in time')), ms))),
  ]).finally(() => clearTimeout(timer));
}

/** The notice on the board, made from the request as it stands. */
async function makeNotice(requestId: string, chosen: BotRemittanceSettings) {
  const request = await prisma.botRemittanceRequest.findUniqueOrThrow({ where: { id: requestId } });
  const missing = missingOf(request).map((entry) => MISSING_WORD[entry]);
  const way = request.method === CASH ? 'نقداً من المكتب' : request.method ? `${request.method}${request.account ? ` ${request.account}` : ''}` : null;
  const notice = await prisma.remittanceNotice.create({
    data: {
      ownerId: chosen.senderId!,
      chatId: `${BOT_CHAT}${request.id}`,
      imageId: request.imageId,
      customerName: request.name ?? request.pushName,
      customerPhone: request.phone,
      network: request.network ?? 'WESTERN',
      amount: request.amount,
      currency: request.currency,
      country: request.country,
      note: [
        `🤖 البوت ${requestNumber(request.id)}`,
        way ? `الاستلام: ${way}` : null,
        request.reference ? `رقم الحوالة: ${request.reference}` : null,
        missing.length ? `ناقص: ${missing.join('، ')}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 500),
    },
  });
  await prisma.botRemittanceRequest.update({ where: { id: request.id }, data: { noticeId: notice.id } });
  return { request, notice, missing };
}

/**
 * Posted now, or by the half-hour clock if posting fails — the group not
 * reachable, the board's write refused. The request goes back to being asked
 * about when a post fails, so the clock finds it; the customer is told it was
 * received either way, rather than left with an error passed on to the bot.
 */
async function postOrLater(id: string, chosen: BotRemittanceSettings): Promise<void> {
  await post(id, chosen).catch((error) => log.warn('A remittance request was not posted; the clock will try again', { reason: String(error) }));
}

/** Every half-hour-quiet request posted with what it has: run each minute. */
export async function postQuietRequests(): Promise<void> {
  const chosen = await botRemittanceSettings();
  if (!chosen.enabled || !chosen.group || !chosen.senderId) return;
  /*
   * Only the last day's. Left while the bot was off — a week, say — the old
   * ones would all be posted at once on turning it back on, twenty a minute,
   * and sent on to the agents' groups too. They are closed instead: the
   * customer who still wants it sends the notice again.
   */
  const stale = new Date(Date.now() - STALE_MS);
  await prisma.botRemittanceRequest.updateMany({
    where: { status: 'COLLECTING', updatedAt: { lt: stale } },
    data: { status: 'CANCELLED' },
  });
  const quiet = await prisma.botRemittanceRequest.findMany({
    where: { status: 'COLLECTING', updatedAt: { lt: new Date(Date.now() - WAIT_MS), gte: stale } },
    orderBy: { updatedAt: 'asc' },
    select: { id: true },
    take: 20,
  });
  for (const row of quiet) {
    await post(row.id, chosen).catch((error) => log.warn('Could not post a quiet remittance request', { reason: String(error) }));
  }
}

/**
 * A notice sent to its agent's group from the board: the group named, or its
 * country's route. From the number of the teller who owns it, as every notice is.
 */
export async function sendToAgent(noticeId: string, groupChat: string | null) {
  const notice = await prisma.remittanceNotice.findUnique({ where: { id: noticeId } });
  if (!notice) throw errors.notFound('RemittanceNotice', noticeId);
  let group = groupChat;
  if (!group) {
    const { routeFor } = await import('./remittance-routes.service');
    group = (await routeFor('IN', notice.country, notice.network))?.chat ?? null;
  }
  if (!group) throw errors.precondition('No group is linked to its country', 'errors.noticeNoRoute');
  const { sendForCheck } = await import('./remittance-notice.service');
  return sendForCheck(notice.ownerId, notice.id, group);
}

/** A notice's customer from the bot, told on the private number: words, and a photo under them when there is one. */
export async function tellBotCustomer(chatId: string, words: string, image?: { data: Buffer; mimeType: string }) {
  const request = await prisma.botRemittanceRequest.findUnique({ where: { id: chatId.slice(BOT_CHAT.length) } });
  if (!request) throw errors.notFound('BotRemittanceRequest', chatId);
  const { replyPrivately, sendPrivateImage } = await import('./whatsapp.service');
  if (image) await sendPrivateImage(request.chat, image.data, image.mimeType, words);
  else await replyPrivately(request.chat, words);
}
