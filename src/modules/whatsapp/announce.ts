import 'server-only';
import { dealAccount, DEAL_ACCOUNT_SELECT } from '@/modules/bank/deal-account';
import { prisma } from '@/core/db/prisma';
import { on } from '@/core/events/bus';
import { SENT_MARK, sentWords } from './sent-words';
import { markFor, type MarkEvent } from '@/modules/bank/sent-reply';
import { receiptFiles } from '@/modules/bank/bank-receipts.service';
import { toDecimalString } from '@/core/money/money';
import { createBotLogger } from '@/modules/whatsapp/bot-issues';
import { HOME_CURRENCY } from '@/lib/home-currency';
import { TRANSACTION_TYPE_META, type TransactionType } from '@/modules/exchange/transaction-types';
import * as settings from '@/modules/settings/settings.service';
import { intakeNote, shareable, type Shareable } from '@/modules/exchange/share.service';
import {
  composeWithdrawal,
  composeWithdrawalDeleted,
  composeWithdrawalName,
  composeWithdrawalNameDeleted,
  parseTiktokRecipients,
  TIKTOK_DEAL_TYPE,
} from '@/modules/tiktok/tiktok-message';
import { copyGroupFor, groupFor, parseRoutes } from './group-routes';
import { forwardTargets, parseForwardRules } from './group-forward';
import {
  editSent,
  isLinked,
  reactTo,
  replyToSent,
  sendImage,
  sendText,
  ownNumberFor,
  sentStub,
  type SentMessage,
} from './whatsapp.service';

/**
 * Every deal, to the office's WhatsApp group, the moment it is recorded — and
 * every deletion, so the group never holds a deal that no longer stands
 * without being told.
 *
 * A deal is written exactly as the office shares one by hand: the number, the
 * name, the bank or wallet, the amount, a line each with a blank between — the
 * same words the share button produces, so the two can never drift apart.
 * Then the bot answers its own message with what kind of deal it was —
 * «صرافة», «استلام يواس» — as a reply, so the kind sits on the deal it names
 * however busy the group gets.
 *
 * After the posting and apart from it: a group that could not be reached is
 * logged, never a deal that failed. And only when the manager has switched it
 * on, chosen a group, and the number is linked.
 */

const log = createBotLogger('whatsapp:announce');

export interface AnnouncedDeal {
  reference: string;
  type: string;
  status: string;
  fromCurrency: string;
  fromAmount: bigint;
  toCurrency: string;
  toAmount: bigint;
  payoutBankAmount: bigint;
  payoutBankChannel: string | null;
  payoutAccount: string | null;
  intakeBrokerAmount: bigint;
  intakeBankChannel: string | null;
  counterpartyName: string | null;
  counterpartyPhone: string | null;
  notes: string | null;
  createdAt: Date;
  customer: { fullNameAr: string; phone: string | null } | null;
  createdBy: { fullNameAr: string } | null;
}

/** "320" rather than "320.00", the way the office writes it. */
const figure = (amount: bigint) => toDecimalString(amount, 2).replace(/\.00$/, '');

/** What the deal is called in the group: buying and selling said plainly. */
export function titleOf(deal: Pick<AnnouncedDeal, 'type' | 'fromCurrency' | 'toCurrency'>): string {
  if (deal.type === 'EXCHANGE' || deal.type === 'ATM_EXCHANGE') {
    return deal.fromCurrency === HOME_CURRENCY
      ? `بيع ${deal.toCurrency}`
      : deal.toCurrency === HOME_CURRENCY
        ? `شراء ${deal.fromCurrency}`
        : `تصريف ${deal.fromCurrency} ← ${deal.toCurrency}`;
  }
  return TRANSACTION_TYPE_META[deal.type as TransactionType]?.nameAr ?? deal.type;
}

export function composeDeletion(
  deal: Pick<
    AnnouncedDeal,
    'reference' | 'type' | 'fromCurrency' | 'fromAmount' | 'toCurrency' | 'toAmount'
  >,
  by: string | null,
  reason: string | null,
): string {
  return [
    `🔴 *حذف عملية — ${titleOf(deal)}*`,
    `المرجع: ${deal.reference}`,
    `كانت: ${figure(deal.fromAmount)} ${deal.fromCurrency} ← ${figure(deal.toAmount)} ${deal.toCurrency}`,
    reason?.trim() ? `السبب: ${reason.trim()}` : null,
    by ? `حذفها: ${by}` : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n');
}

const DEAL_SELECT = {
  reference: true,
  type: true,
  status: true,
  fromCurrency: true,
  fromAmount: true,
  toCurrency: true,
  toAmount: true,
  payoutBankAmount: true,
  payoutBankChannel: true,
  payoutAccount: true,
  intakeBrokerAmount: true,
  intakeBankChannel: true,
  counterpartyName: true,
  counterpartyPhone: true,
  deliveredAmount: true,
  deliveredUnit: true,
  payoutAddress: true,
  unannounced: true,
  announcedChat: true,
  announcedMessageId: true,
  copyChat: true,
  copyMessageId: true,
  notes: true,
  createdAt: true,
  customer: { select: { fullNameAr: true, phone: true } },
  createdBy: { select: { fullNameAr: true } },
} as const;

/** The group to write to about a deal of this type, or null when the office has not asked for it. */
async function target(type: string): Promise<string | null> {
  if (!(await settings.getBoolean('whatsapp.enabled'))) return null;
  const group = groupFor(
    type,
    parseRoutes(await settings.getString('whatsapp.groupRoutes')),
    (await settings.getString('whatsapp.groupId')).trim(),
  );
  if (!group || !isLinked()) return null;
  return group;
}

/**
 * The group that is sent a TikTok withdrawal's photo and name alone: the group
 * of whom it was sent to — the one who pays it out — when one was chosen and
 * still has a group; else the name group, as before. The withdrawal in full
 * always goes to the TikTok group.
 */
async function tiktokNameTarget(recipient: string | null | undefined): Promise<string | null> {
  if (recipient) {
    if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return null;
    const chosen = parseTiktokRecipients(await settings.getString('whatsapp.tiktokRecipients')).find(
      (entry) => entry.name === recipient,
    );
    if (chosen) return chosen.group.id;
  }
  return copyTarget(TIKTOK_DEAL_TYPE);
}

/** The bank transfers group, or null when none is chosen or WhatsApp is off. */
async function bankTarget(): Promise<string | null> {
  if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return null;
  return parseRoutes(await settings.getString('whatsapp.groupRoutes')).BANK_COPY?.id ?? null;
}

/** The group a deal's number and sum also go to, or null. */
async function copyTarget(type: string): Promise<string | null> {
  if (!(await settings.getBoolean('whatsapp.enabled'))) return null;
  const group = copyGroupFor(
    type,
    parseRoutes(await settings.getString('whatsapp.groupRoutes')),
    (await settings.getString('whatsapp.groupId')).trim(),
  );
  return group && isLinked() ? group : null;
}

/** The word the office uses for each kind of deal, said in the reply. */
const KIND_LABEL: Record<string, string> = {
  EXCHANGE: 'صرافة',
  ATM_EXCHANGE: 'سحب ماكينة — صرافة',
  WALLET_CASHOUT: 'صرافة',
  WALLET_TOPUP: 'إيداع في محفظة',
  USDT_RECEIVE: 'استلام يواس',
  USDT_GOLD: 'استلام يواس لقسم الذهب',
  USDT_SEND: 'سحب يواس',
  USDT_SALE: 'بيع يواس',
  REMITTANCE_OUT: 'حوالة صادرة',
  REMITTANCE_IN: 'حوالة واردة',
  PAYPAL_OUT: 'باي بال صادرة',
  PAYPAL_IN: 'باي بال واردة',
};

export function kindLabel(type: string): string {
  return KIND_LABEL[type] ?? TRANSACTION_TYPE_META[type as TransactionType]?.nameAr ?? type;
}

/**
 * Whether the group hears of a deal at all.
 *
 * An exchange handed over entirely in cash is finished at the counter: the
 * customer walked away with the notes and there is nothing for anyone in the
 * group to send. So only an exchange with a transfer in it is written — in
 * whole or in part. Every other kind is written as before.
 */
export function announced(deal: { type: string; bankPayout: boolean; bankIntake?: boolean }): boolean {
  // Paid in by transfer too: the group checks the money reached the office's account.
  return deal.type !== 'EXCHANGE' || deal.bankPayout || Boolean(deal.bankIntake);
}

/**
 * The deal's message, once the deal can be read.
 *
 * The event fires when the deal is written, but a screen like the exchange
 * machine writes it inside a larger database transaction of its own — and
 * until that commits, nothing outside it can see the row. Reading at once
 * found nothing, and the machine's deals were never announced. So it asks
 * again for a few seconds; a deal whose transaction rolled back never
 * appears, and is rightly never sent.
 */
async function settled(
  transactionId: string,
  load: (id: string) => Promise<Shareable>,
  pause: number,
): Promise<Shareable | null> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      return await load(transactionId);
    } catch (error) {
      if ((error as { code?: string }).code !== 'NOT_FOUND') return null;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
  return null;
}

export interface DealPhoto {
  data: Uint8Array;
  mimeType: string;
  kind: string;
}

const PHOTO_WORDS: Record<string, string> = {
  PAYMENT: 'دليل الدفع',
  BENEFICIARY: 'بيانات المستفيد',
  ADDRESS: 'عنوان التحويل',
};

export interface AnnounceDeps {
  /** The group to write to about a deal of this type, or null when nothing should be sent. */
  target: (type: string) => Promise<string | null>;
  load: (id: string) => Promise<Shareable>;
  send: (jid: string, text: string, quoted?: SentMessage) => Promise<SentMessage>;
  /** The photos the deal carries, the one to go with its message first. */
  photos?: (id: string) => Promise<DealPhoto[]>;
  sendPhoto?: (
    jid: string,
    photo: DealPhoto,
    caption: string,
    quoted?: SentMessage,
  ) => Promise<SentMessage>;
  /** Between attempts to read a deal not yet committed. */
  pause?: number;
  /** Keeps which message the deal went out as, so its cancellation can be marked on it. */
  remember?: (transactionId: string, chat: string, messageId: string) => Promise<void>;
}

export type AnnounceOutcome = 'SKIPPED' | 'NOT_FOUND' | 'SEND_FAILED' | 'NO_REPLY' | 'SENT';

/** These go out as the office writes them: their photos and words, and no label beside. */
const BARE: string[] = ['REMITTANCE_OUT', 'PAYPAL_OUT', 'USDT_SALE'];

/**
 * One deal to the group: its message, then the kind as a reply to it.
 *
 * The reply goes only once the message itself is confirmed sent — a kind
 * hanging under nothing, or under the previous deal, would be worse than no
 * kind at all. Nothing here throws: a failure is logged and said in the
 * outcome, and the deal it was about is untouched.
 */
export async function announceDeal(
  transactionId: string,
  deps: AnnounceDeps,
): Promise<AnnounceOutcome> {
  const message = await settled(transactionId, deps.load, deps.pause ?? 500);
  if (!message?.text) return 'NOT_FOUND';
  if (!announced(message)) return 'SKIPPED';

  const group = await deps.target(message.type);
  if (!group) return 'SKIPPED';

  /*
   * The deal's photo goes with its message, as the caption. A photo that cannot
   * be read or sent never costs the group the deal: it goes as words instead.
   */
  const bare = BARE.includes(message.type);
  let sent: SentMessage | undefined;
  let photos: DealPhoto[] = [];
  let rest: DealPhoto[] = [];
  // Whether the words are out. A remittance with both photos holds them for the second.
  let said = false;
  // Paid in notes there is no transfer to show, so this opens the message in its place.
  const note = message.cashNote ?? null;
  if (deps.photos && deps.sendPhoto) {
    try {
      photos = await deps.photos(transactionId);
      rest = photos.slice(1);
      if (note && photos[0]?.kind !== 'PAYMENT') {
        sent = await deps.send(group, note);
        rest = photos;
      } else if (photos[0]) {
        const holdWords =
          bare &&
          (Boolean(note) ||
            (photos[0].kind === 'PAYMENT' && photos.some((p) => p.kind === 'BENEFICIARY')));
        sent = await deps.sendPhoto(group, photos[0], holdWords ? (note ?? '') : message.text);
        said = !holdWords;
      }
    } catch (error) {
      log.warn('Could not send a deal’s photo; sending its words', {
        reference: message.reference,
        error,
      });
      sent = undefined;
    }
  }

  try {
    if (!sent && note) {
      sent = await deps.send(group, note);
    } else if (!sent) {
      sent = await deps.send(group, message.text);
      said = true;
    }
  } catch (error) {
    log.warn('Could not announce a deal', { reference: message.reference, error });
    return 'SEND_FAILED';
  }
  if (!sent?.key?.id) {
    log.warn('A deal went out without an id to reply to', { reference: message.reference });
    return 'NO_REPLY';
  }
  await deps.remember?.(transactionId, group, sent.key.id).catch((error) =>
    log.warn('Could not keep which message a deal went out as', {
      reference: message.reference,
      error,
    }),
  );

  let outcome: AnnounceOutcome = 'SENT';
  if (!bare) {
    try {
      await deps.send(
        group,
        [kindLabel(message.type), message.kindDetail].filter(Boolean).join(' '),
        sent,
      );
    } catch (error) {
      log.warn('Could not label a deal', { reference: message.reference, error });
      outcome = 'NO_REPLY';
    }
  }

  // The rest as replies to the deal, each saying what it is, or carrying the words held back.
  for (const photo of rest) {
    const carries = !said && photo.kind === 'BENEFICIARY';
    try {
      await deps.sendPhoto?.(
        group,
        photo,
        carries ? message.text : (PHOTO_WORDS[photo.kind] ?? ''),
        sent,
      );
      if (carries) said = true;
    } catch (error) {
      log.warn('Could not send one of a deal’s photos', { reference: message.reference, error });
    }
  }

  // The photo meant to carry them failed: the group still gets the words.
  if (!said) {
    try {
      await deps.send(group, message.text, sent);
    } catch (error) {
      log.warn('Could not announce a deal', { reference: message.reference, error });
      return 'NO_REPLY';
    }
  }
  return outcome;
}

/**
 * A remittance's number and sum on their own, to the group that acts on them. Apart
 * from the deal's own message, so that neither failing costs the other.
 */
export async function copyNumberAndSum(
  transactionId: string,
  deps: Pick<AnnounceDeps, 'load' | 'send' | 'pause' | 'photos' | 'sendPhoto' | 'remember'> & {
    target: (type: string) => Promise<string | null>;
  },
): Promise<void> {
  const message = await settled(transactionId, deps.load, deps.pause ?? 500);
  const text = message?.copyText;
  if (!message || !text) return;
  const group = await deps.target(message.type);
  if (!group) return;
  const keep = async (sent: SentMessage | undefined) => {
    if (!sent?.key?.id) return;
    await deps.remember?.(transactionId, group, sent.key.id).catch((error) =>
      log.warn('Could not keep which message a copy went out as', {
        reference: message.reference,
        error,
      }),
    );
  };

  // A sale's address photo is where its coins go: it carries the words when there is one.
  if (message.type === 'USDT_SALE' && deps.photos && deps.sendPhoto) {
    try {
      const address = (await deps.photos(transactionId)).find((p) => p.kind === 'ADDRESS');
      if (address) {
        await keep(await deps.sendPhoto(group, address, text));
        return;
      }
    } catch (error) {
      log.warn('Could not copy a sale’s address photo; sending its words', {
        reference: message.reference,
        error,
      });
    }
  }
  await deps
    .send(group, text)
    .then(keep)
    .catch((error) => {
      log.warn('Could not copy a deal’s part to its group', {
        reference: message.reference,
        error,
      });
    });
}

/**
 * What the group holding only a number and sum is told when the deal is deleted:
 * the same two lines, marked. Nothing of what the customer paid or the office charged.
 * A remittance only written down has no number and went to no such group, so nothing.
 */
export function composeCopyCancelled(deal: {
  type?: string;
  toAmount?: bigint;
  toCurrency?: string;
  payoutBankAmount?: bigint;
  payoutAccount?: string | null;
  payoutBankChannel?: string | null;
  payoutAddress?: string | null;
  counterpartyPhone: string | null;
  customer: { phone: string | null } | null;
  deliveredAmount: bigint | null;
  deliveredUnit: string | null;
}): string | null {
  // A transfer copied on its own: cancelled as the transfer, and only if there was one.
  if (deal.type === 'EXCHANGE' || deal.type === 'ATM_EXCHANGE' || deal.type === 'WALLET_CASHOUT' || deal.type === 'USDT_RECEIVE') {
    if (!deal.payoutBankAmount) return null;
    return [
      '🔴 *تحويل ملغى*',
      deal.payoutAccount?.trim() || deal.customer?.phone || deal.counterpartyPhone,
      deal.payoutBankChannel,
      `${figure(deal.payoutBankAmount)} ${deal.toCurrency ?? ''}`.trim(),
    ]
      .filter((line): line is string => Boolean(line))
      .join('\n\n');
  }
  if (deal.type === 'USDT_SALE') {
    return [
      '🔴 *إيداع ملغى*',
      deal.toAmount ? `${figure(deal.toAmount)} USDT` : null,
      deal.payoutAddress,
    ]
      .filter((line): line is string => Boolean(line))
      .join('\n\n');
  }
  const phone = deal.customer?.phone ?? deal.counterpartyPhone;
  if (!phone && !deal.deliveredAmount) return null;
  const sum = deal.deliveredAmount
    ? `${figure(deal.deliveredAmount)} ${deal.deliveredUnit ?? ''}`.trim()
    : null;
  return ['🔴 *حوالة ملغاة*', phone, sum]
    .filter((line): line is string => Boolean(line))
    .join('\n\n');
}

/** The ❌ on the messages a cancelled deal went out as. */
function markCancelled(deal: MarkedDeal): Promise<void> {
  return markMessages(deal, 'cancelled');
}

interface MarkedDeal {
  reference: string;
  announcedChat: string | null;
  announcedMessageId: string | null;
  copyChat: string | null;
  copyMessageId: string | null;
}

/**
 * A reaction on the messages a deal went out as, each as the office set marks
 * for its group («بوت المجموعات»); none where that mark is turned off. One
 * failing does not stop the other.
 */
async function markMessages(deal: MarkedDeal, event: MarkEvent | { emoji: string }): Promise<void> {
  if (!isLinked()) return;
  // A mark the office sets (an event), or one put as it is (🤳 edited, '' taken off).
  const reply = typeof event === 'string' ? await (await import('@/modules/bank/sent-reply.service')).sentReply() : null;
  const marks = [
    [deal.announcedChat, deal.announcedMessageId],
    [deal.copyChat, deal.copyMessageId],
  ] as const;
  for (const [chat, messageId] of marks) {
    if (!chat || !messageId) continue;
    const emoji = typeof event === 'string' ? markFor(reply!, event, chat) : event.emoji;
    if (emoji === null) continue;
    await reactTo(chat, messageId, emoji).catch((error) =>
      log.warn('Could not mark a deal’s message', { reference: deal.reference, emoji, error }),
    );
  }
}

/** What the bot puts on a deal's message once the deal is cancelled. */
export const CANCELLED_MARK = '❌';

/** What the bot puts on a deal's message once its transfer was sent from the bank. */
export { SENT_MARK, sentWords };

/** What the bot puts on a deal's message once any of its details were changed. */
export const EDITED_MARK = '🤳';

/** How long WhatsApp lets a message be edited, less a margin for the clock and the send. */
export const EDIT_WINDOW_MS = 13 * 60 * 1000;

/** Heads the reply that corrects a deal's message once it can no longer be edited. */
export const CORRECTION_HEAD = `${EDITED_MARK} تصحيح`;

export interface EditedDeal {
  reference: string;
  type: string;
  status: string;
  createdAt: Date;
  announcedChat: string | null;
  announcedMessageId: string | null;
  copyChat: string | null;
  copyMessageId: string | null;
}

export interface ReannounceDeps {
  load: (id: string) => Promise<Shareable | null>;
  /** Whether the deal went out with a photo, its words then a caption that cannot be edited here. */
  hasPhotos: (id: string) => Promise<boolean>;
  edit: (chat: string, messageId: string, text: string) => Promise<void>;
  reply: (chat: string, messageId: string, text: string) => Promise<unknown>;
  now?: () => number;
}

/**
 * A deal's messages brought in line with it after its details were changed.
 *
 * Rewritten in place while WhatsApp still allows it; after that, or for a
 * message that went out as a photo's caption, the corrected words go as a reply
 * to the old message, headed so that nobody reads it as a second deal.
 * Returns what was done with each message, for the tests and the log.
 */
export async function reannounceEdited(
  transactionId: string,
  deal: EditedDeal,
  deps: ReannounceDeps,
): Promise<('EDITED' | 'REPLIED' | 'FAILED')[]> {
  if (deal.status === 'REVERSED') return [];
  const message = await deps.load(transactionId);
  if (!message) return [];
  const fresh = (deps.now ?? Date.now)() - deal.createdAt.getTime() < EDIT_WINDOW_MS;
  const photos = await deps.hasPhotos(transactionId);

  const parts = [
    {
      chat: deal.announcedChat,
      id: deal.announcedMessageId,
      text: message.detailText ?? message.text,
      // A cash remittance opens with what was taken; a deal with a photo carries its words under it.
      editable: !photos && !message.cashNote,
    },
    {
      chat: deal.copyChat,
      id: deal.copyMessageId,
      text: message.copyText ?? null,
      // A sale's copy is the address photo, its words the caption.
      editable: deal.type !== 'USDT_SALE',
    },
  ];

  const done: ('EDITED' | 'REPLIED' | 'FAILED')[] = [];
  for (const part of parts) {
    if (!part.chat || !part.id || !part.text) continue;
    if (fresh && part.editable) {
      try {
        await deps.edit(part.chat, part.id, part.text);
        done.push('EDITED');
        continue;
      } catch (error) {
        log.warn('Could not edit a deal’s message; correcting it in a reply', {
          reference: deal.reference,
          error,
        });
      }
    }
    try {
      await deps.reply(part.chat, part.id, `${CORRECTION_HEAD}\n\n${part.text}`);
      done.push('REPLIED');
    } catch (error) {
      log.warn('Could not correct a deal’s message', { reference: deal.reference, error });
      done.push('FAILED');
    }
  }
  return done;
}

/** A deal's photos, what was paid before who it is for. */
function dealPhotos(transactionId: string) {
  return prisma.transactionProof.findMany({
    where: { transactionId },
    orderBy: [{ kind: 'desc' }, { createdAt: 'asc' }],
    select: { data: true, mimeType: true, kind: true },
  });
}

/**
 * Whether a deal went out to the group as a photo, its words a caption that
 * cannot be edited here. Only a photo recorded with the deal does that: one added
 * afterwards from the deal's page goes as a message of its own, and leaves the
 * deal's words a plain message that can still be edited in place.
 */
async function wentWithPhoto(
  transactionId: string,
  recordedAt: Date,
  kind?: 'PAYMENT',
): Promise<boolean> {
  const count = await prisma.transactionProof.count({
    where: {
      transactionId,
      ...(kind ? { kind } : {}),
      // Written in the same database transaction as the deal: within moments of it.
      createdAt: { lte: new Date(recordedAt.getTime() + 60_000) },
    },
  });
  return count > 0;
}

let registered = false;

export function registerWhatsappSubscribers(): void {
  if (registered) return;
  registered = true;

  // A remittance paid to the customer's bank, sent: the customer told with the receipt, on their own WhatsApp.
  on('transaction.transferSent', 'whatsapp-remittance-told', async ({ transactionId }) => {
    const { tellCustomerSent } = await import('./remittance-notice.service');
    await tellCustomerSent(transactionId).catch((error) =>
      log.warn('Could not tell a customer their remittance was sent', { error }),
    );
  });

  on('transaction.posted', 'whatsapp-announce-deal', async ({ transactionId, unannounced }) => {
    if (unannounced) return;
    await sendDealMessages(transactionId);
  });

  // A photo added after the deal went out: the group gets it, saying which deal.
  on('transaction.proofAdded', 'whatsapp-announce-proof', async ({ transactionId, proofId }) => {
    const [message, proof] = await Promise.all([
      shareable(transactionId, 'ar'),
      prisma.transactionProof.findUnique({
        where: { id: proofId },
        select: { data: true, mimeType: true, kind: true },
      }),
    ]);
    if (!proof) return;
    const group = await target(message.type);
    if (!group) return;
    await sendImage(
      group,
      Buffer.from(proof.data),
      `${PHOTO_WORDS[proof.kind] ?? ''}\n\n${message.text}`,
      undefined,
      proof.mimeType,
    ).catch((error) =>
      log.warn('Could not send a payment photo', { reference: message.reference, error }),
    );
  });

  /*
   * A withdrawal goes whole to its group, and the photo with the name alone to a
   * second one if the office chose one. Each on its own, so neither failing costs the other.
   */
  on('tiktok.recorded', 'whatsapp-announce-tiktok', async ({ withdrawalId }) => {
    const row = await prisma.tiktokWithdrawal.findUnique({
      where: { id: withdrawalId },
    });
    if (!row) return;
    const [group, nameGroup, bank] = await Promise.all([
      target(TIKTOK_DEAL_TYPE),
      tiktokNameTarget(row.recipient),
      bankTarget(),
    ]);
    if (!group && !nameGroup && !bank) return;
    const photo = Buffer.from(row.data);
    const transfer = row.payoutAmount - row.cashAmount;
    /*
     * The bank group hears of a withdrawal once. A forwarding rule that passes
     * the withdrawal's group on to the bank group already carries it there, so
     * the desk's own copy is not sent as well; and the name group, when it is
     * the bank group, is told by that one message rather than a second.
     */
    const ruleCarries = Boolean(
      group &&
        bank &&
        bank !== group &&
        forwardTargets(parseForwardRules(await settings.getString('whatsapp.forwardRules')), {
          chat: group,
          text: composeWithdrawal(row),
          caption: true,
          senderPhone: await ownNumberFor(group),
        }).includes(bank),
    );
    const bankHearsIt = Boolean(bank && transfer > 0n);
    let announcedId: string | null = null;
    if (group) {
      const sent = await sendImage(group, photo, composeWithdrawal(row), undefined, row.mimeType).catch(
        (error) => {
          log.warn('Could not send a TikTok withdrawal', { withdrawalId, error });
          return undefined;
        },
      );
      // Kept, so the bank desk can find it in the group and follow what happens to it.
      if (sent?.key.id) {
        announcedId = sent.key.id;
        await prisma.tiktokWithdrawal
          .update({ where: { id: withdrawalId }, data: { announcedChat: group, announcedMessageId: sent.key.id } })
          .catch((error) => log.warn('Could not keep a TikTok withdrawal’s message', { withdrawalId, error }));
      }
      // Its further photos as replies to it, so they read as one withdrawal.
      const extras = await prisma.tiktokPhoto.findMany({
        where: { withdrawalId },
        orderBy: { createdAt: 'asc' },
        select: { data: true, mimeType: true },
      });
      for (const extra of extras) {
        await sendImage(group, Buffer.from(extra.data), 'صورة إضافية', sent, extra.mimeType).catch(
          (error) => log.warn('Could not send a TikTok withdrawal’s photo', { withdrawalId, error }),
        );
      }
    }
    if (nameGroup && !(bankHearsIt && nameGroup === bank) && nameGroup !== group) {
      await sendImage(nameGroup, photo, composeWithdrawalName(row), undefined, row.mimeType).catch(
        (error) => log.warn('Could not send a TikTok withdrawal’s name', { withdrawalId, error }),
      );
    }

    /*
     * What it pays by transfer goes to the bank transfers group too, as every
     * other transfer does — the account, the bank, the name and that part's
     * sum — so the bank desk lists it, follows it and marks it sent. Nothing
     * paid in notes goes there.
     */
    if (bank && transfer > 0n && ruleCarries && group && announcedId) {
      // The rule's copy is the bank group's message: found once the rule has passed it on.
      const source = announcedId;
      for (let attempt = 0; attempt < 6; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        const passed = await prisma.groupForward.findFirst({
          where: { sourceChat: group, sourceWaId: source, targetChat: bank, targetWaId: { not: null } },
          select: { targetWaId: true },
        });
        if (passed?.targetWaId) {
          await prisma.tiktokWithdrawal
            .update({ where: { id: withdrawalId }, data: { bankChat: bank, bankMessageId: passed.targetWaId } })
            .catch((error) => log.warn('Could not keep a TikTok transfer’s bank message', { withdrawalId, error }));
          break;
        }
      }
    } else if (bank && transfer > 0n) {
      const words = composeWithdrawal({ ...row, payoutAmount: transfer, cashAmount: 0n });
      const sent =
        bank === group
          ? null
          : await sendText(bank, words).catch((error) => {
              log.warn('Could not copy a TikTok transfer to the bank group', { withdrawalId, error });
              return undefined;
            });
      const kept = bank === group
        ? await prisma.tiktokWithdrawal.findUnique({ where: { id: withdrawalId }, select: { announcedMessageId: true } })
        : null;
      const messageId = sent?.key.id ?? kept?.announcedMessageId ?? null;
      if (messageId) {
        await prisma.tiktokWithdrawal
          .update({ where: { id: withdrawalId }, data: { bankChat: bank, bankMessageId: messageId } })
          .catch((error) => log.warn('Could not keep a TikTok transfer’s bank message', { withdrawalId, error }));
      }
    }
  });

  // A photo attached afterwards goes to the group with whose withdrawal it is.
  on('tiktok.photoAdded', 'whatsapp-announce-tiktok-photo', async ({ withdrawalId, photoId }) => {
    const [row, photo] = await Promise.all([
      prisma.tiktokWithdrawal.findUnique({ where: { id: withdrawalId } }),
      prisma.tiktokPhoto.findUnique({ where: { id: photoId }, select: { data: true, mimeType: true } }),
    ]);
    if (!row || !photo || row.deletedAt) return;
    const group = row.announcedChat ?? (await target(TIKTOK_DEAL_TYPE));
    if (!group) return;
    await sendImage(
      group,
      Buffer.from(photo.data),
      `صورة إضافية\n\n${composeWithdrawal(row)}`,
      undefined,
      photo.mimeType,
    ).catch((error) => log.warn('Could not send a TikTok withdrawal’s photo', { withdrawalId, error }));
  });

  /*
   * A withdrawal put right by the manager. Its message in the group is a photo,
   * whose words cannot be rewritten here: it gets the edit mark and the right
   * words in a reply under it. The bank group's copy, when the bot wrote it as
   * words and WhatsApp still allows it, is rewritten in place; otherwise it is
   * corrected the same way. A transfer that appears gets its copy now; one that
   * became notes is told so, and leaves the desk's list.
   */
  on('tiktok.edited', 'whatsapp-announce-tiktok-edit', async ({ withdrawalId, before }) => {
    if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return;
    const row = await prisma.tiktokWithdrawal.findUnique({ where: { id: withdrawalId } });
    if (!row || row.deletedAt) return;
    const words = composeWithdrawal(row);
    if (row.announcedChat && row.announcedMessageId) {
      await reactTo(row.announcedChat, row.announcedMessageId, EDITED_MARK).catch(() => undefined);
      await replyToSent(row.announcedChat, row.announcedMessageId, `${CORRECTION_HEAD}

${words}`).catch((error) =>
        log.warn('Could not correct a TikTok withdrawal in its group', { withdrawalId, error }),
      );
    }

    const transfer = row.payoutAmount - row.cashAmount;
    const wasTransfer = BigInt(before.payoutAmount) - BigInt(before.cashAmount);
    const bankChanged =
      transfer !== wasTransfer ||
      row.account !== before.account ||
      row.channel !== before.channel ||
      row.beneficiaryName.trim() !== before.beneficiaryName.trim();
    const bankWords = composeWithdrawal({ ...row, payoutAmount: transfer, cashAmount: 0n });
    const bank = row.bankChat;
    const separate = bank && bank !== row.announcedChat;

    if (bank && row.bankMessageId && bankChanged && separate) {
      if (transfer > 0n) {
        // Rewritten only when it is the bot's own words, not a photo a rule passed on.
        const forwarded = await prisma.groupForward.findFirst({
          where: { targetChat: bank, targetWaId: row.bankMessageId },
          select: { id: true },
        });
        const fresh = Date.now() - row.createdAt.getTime() < EDIT_WINDOW_MS;
        let edited = false;
        if (!forwarded && fresh) {
          edited = await editSent(bank, row.bankMessageId, bankWords).then(
            () => true,
            (error) => {
              log.warn('Could not rewrite a TikTok transfer in the bank group; correcting it in a reply', { withdrawalId, error });
              return false;
            },
          );
        }
        await reactTo(bank, row.bankMessageId, EDITED_MARK).catch(() => undefined);
        if (!edited) {
          await replyToSent(bank, row.bankMessageId, `${CORRECTION_HEAD}

${bankWords}`).catch((error) =>
            log.warn('Could not correct a TikTok transfer in the bank group', { withdrawalId, error }),
          );
        }
      } else {
        await reactTo(bank, row.bankMessageId, EDITED_MARK).catch(() => undefined);
        await replyToSent(bank, row.bankMessageId, `${CORRECTION_HEAD}

لا تحويل لهذا السحب — يُدفع نقداً`).catch((error) =>
          log.warn('Could not say a TikTok transfer became cash', { withdrawalId, error }),
        );
        // Nothing left for the desk to send.
        await prisma.tiktokWithdrawal
          .update({ where: { id: withdrawalId }, data: { bankChat: null, bankMessageId: null } })
          .catch((error) => log.warn('Could not take a TikTok withdrawal off the desk', { withdrawalId, error }));
      }
    } else if (!row.bankMessageId && transfer > 0n && wasTransfer === 0n) {
      // Notes before, a transfer now: the bank group hears of it as any other.
      const target = await bankTarget();
      if (target && target !== row.announcedChat) {
        const sent = await sendText(target, bankWords).catch((error) => {
          log.warn('Could not copy a TikTok transfer to the bank group', { withdrawalId, error });
          return undefined;
        });
        if (sent?.key.id) {
          await prisma.tiktokWithdrawal
            .update({ where: { id: withdrawalId }, data: { bankChat: target, bankMessageId: sent.key.id } })
            .catch((error) => log.warn('Could not keep a TikTok transfer’s bank message', { withdrawalId, error }));
        }
      }
    }

    // Sent to someone else now: their group gets the photo with the name.
    if (row.recipient && row.recipient !== before.recipient) {
      const nameGroup = await tiktokNameTarget(row.recipient);
      if (nameGroup && nameGroup !== row.announcedChat) {
        await sendImage(nameGroup, Buffer.from(row.data), composeWithdrawalName(row), undefined, row.mimeType).catch((error) =>
          log.warn('Could not send a TikTok withdrawal’s name to its new group', { withdrawalId, error }),
        );
      }
    }
  });

  on('tiktok.deleted', 'whatsapp-announce-tiktok-deletion', async ({ withdrawalId, by }) => {
    const row = await prisma.tiktokWithdrawal.findUnique({
      where: { id: withdrawalId },
      select: {
        recipient: true,
        announcedChat: true,
        amount: true,
        currency: true,
        account: true,
        beneficiaryName: true,
        channel: true,
        payoutAmount: true,
        bankChat: true,
      },
    });
    if (!row) return;
    const [group, nameGroup] = await Promise.all([
      row.announcedChat ? Promise.resolve(row.announcedChat) : target(TIKTOK_DEAL_TYPE),
      tiktokNameTarget(row.recipient),
    ]);
    if (group) {
      await sendText(group, composeWithdrawalDeleted(row, by)).catch((error) =>
        log.warn('Could not announce a TikTok deletion', { withdrawalId, error }),
      );
    }
    // Told there once: not again when a forwarding rule passes the group's word on to it.
    const ruleCarriesDeletion = Boolean(
      group &&
        row.bankChat &&
        forwardTargets(parseForwardRules(await settings.getString('whatsapp.forwardRules')), {
          chat: group,
          text: composeWithdrawalDeleted(row, by),
          caption: false,
          senderPhone: await ownNumberFor(group),
        }).includes(row.bankChat),
    );
    if (row.bankChat && row.bankChat !== group && !ruleCarriesDeletion) {
      await sendText(row.bankChat, composeWithdrawalDeleted(row, by)).catch((error) =>
        log.warn('Could not announce a TikTok deletion to the bank group', { withdrawalId, error }),
      );
    }
    if (nameGroup) {
      await sendText(nameGroup, composeWithdrawalNameDeleted(row)).catch((error) =>
        log.warn('Could not cancel a TikTok withdrawal’s name', { withdrawalId, error }),
      );
    }
  });

  on('transaction.edited', 'whatsapp-announce-edit', async ({ transactionId, told }) => {
    if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return;
    const deal = await prisma.transaction.findUnique({
      where: { id: transactionId },
      select: {
        reference: true,
        type: true,
        status: true,
        createdAt: true,
        announcedChat: true,
        announcedMessageId: true,
        copyChat: true,
        copyMessageId: true,
      },
    });
    if (!deal) return;
    // A cancelled deal keeps its ❌; any other is marked as changed, whatever changed.
    if (deal.status !== 'REVERSED') await markMessages(deal, { emoji: EDITED_MARK });
    if (!told || !(await settings.getBoolean('whatsapp.editMessages'))) return;
    await reannounceEdited(transactionId, deal, {
      load: (id) => shareable(id, 'ar').catch(() => null),
      hasPhotos: (id) => wentWithPhoto(id, deal.createdAt),
      edit: editSent,
      reply: replyToSent,
    });
  });

  /*
   * A transfer sent from the bank desk. Its messages are marked, and it is
   * answered under the one that asked for it — the copy in the transfers group
   * when there is one, else the deal itself — with the number it went to and
   * "تم التحويل", so whoever reads the group sees which one without opening
   * it. The bank's receipt goes with it: the one given when it was marked
   * sent, else the one already kept — as the group it was passed on to
   * answered it with — and the words alone when there is none.
   */
  on('transaction.transferSent', 'whatsapp-announce-sent', async ({ transactionId, proofId }) => {
    if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return;
    const { sentReply } = await import('@/modules/bank/sent-reply.service');
    const { pickReceipts, renderWords, sumWords } = await import('@/modules/bank/sent-reply');
    const reply = await sentReply();
    const deal = await prisma.transaction.findUnique({
      where: { id: transactionId },
      select: {
        reference: true,
        payoutBankAmount: true,
        toCurrency: true,
        ...DEAL_ACCOUNT_SELECT,
        announcedChat: true,
        announcedMessageId: true,
        copyChat: true,
        copyMessageId: true,
      },
    });
    if (!deal) return;
    // Its customer, if they talk to the office on WhatsApp, sent the bank's receipt there too.
    void import('./customer-transfer')
      .then((module) => module.tellCustomerTransfer(transactionId))
      .catch((error) => log.warn('Could not send a customer their transfer receipt', { error }));
    const chat = deal.copyChat ?? deal.announcedChat;
    const messageId = deal.copyChat ? deal.copyMessageId : deal.announcedMessageId;
    if (!chat || !messageId) {
      await markMessages(deal, (await receiptFiles('deal', transactionId)).length ? 'receipt' : 'sent');
      return;
    }
    /*
     * Every receipt it carries, the first with the words under it: a transfer
     * paid in two parts is answered with both. Put right later (one receipt
     * given), only that one goes.
     */
    const given = proofId
      ? await prisma.transactionProof.findUnique({ where: { id: proofId }, select: { data: true, mimeType: true } })
      : null;
    const all = given ? [{ bytes: Buffer.from(given.data), mimeType: given.mimeType }] : await receiptFiles('deal', transactionId);
    // Sent with its receipt: 👍; sent with none yet: ✅, turned 👍 when one comes.
    await markMessages(deal, all.length ? 'receipt' : 'sent');
    if (!reply.reply) return;
    // The receipts the office chose to go under the words.
    const files = pickReceipts(all, reply.receipts);
    // The number it went to, as the desk shows it: the account, else the receiver's phone.
    const words = renderWords(reply.words, { account: dealAccount(deal), amount: sumWords(deal.payoutBankAmount, deal.toCurrency) });
    try {
      if (files.length === 0) await replyToSent(chat, messageId, words);
      for (const [index, file] of files.entries()) {
        await sendImage(chat, file.bytes, index === 0 ? words : '', sentStub(chat, messageId), file.mimeType);
      }
    } catch (error) {
      log.warn('Could not answer a sent transfer in its group', { reference: deal.reference, error });
    }
  });

  // Put back to waiting from the bank desk: the ✅ the bot put on its messages taken off.
  on('transaction.transferReopened', 'whatsapp-announce-reopened', async ({ transactionId }) => {
    if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return;
    const deal = await prisma.transaction.findUnique({
      where: { id: transactionId },
      select: { reference: true, announcedChat: true, announcedMessageId: true, copyChat: true, copyMessageId: true },
    });
    if (deal) await markMessages(deal, { emoji: '' });
  });

  /*
   * The payment put right. A cash remittance went out opening with what was
   * taken in notes: that line is rewritten while WhatsApp allows it, and
   * otherwise corrected in a reply. Either way the deal carries the edit mark.
   */
  on('transaction.intakeChanged', 'whatsapp-announce-intake', async ({ transactionId, wasCash }) => {
    if (!(await settings.getBoolean('whatsapp.enabled')) || !isLinked()) return;
    const deal = await prisma.transaction.findUnique({
      where: { id: transactionId },
      select: {
        reference: true,
        status: true,
        createdAt: true,
        announcedChat: true,
        announcedMessageId: true,
        copyChat: true,
        copyMessageId: true,
      },
    });
    if (!deal || deal.status === 'REVERSED') return;
    await markMessages(deal, { emoji: EDITED_MARK });
    if (!deal.announcedChat || !deal.announcedMessageId) return;
    const note = await intakeNote(transactionId);
    if (!note) return;
    // The line itself only when it went out as words: a payment photo's caption cannot be edited here.
    const openedWithPhoto = await wentWithPhoto(transactionId, deal.createdAt, 'PAYMENT');
    const fresh = Date.now() - deal.createdAt.getTime() < EDIT_WINDOW_MS;
    if (wasCash && !openedWithPhoto && fresh) {
      try {
        await editSent(deal.announcedChat, deal.announcedMessageId, note);
        return;
      } catch (error) {
        log.warn('Could not edit how a deal was paid; correcting it in a reply', {
          reference: deal.reference,
          error,
        });
      }
    }
    await replyToSent(deal.announcedChat, deal.announcedMessageId, `${CORRECTION_HEAD}\n\n${note}`).catch(
      (error) => log.warn('Could not correct how a deal was paid', { reference: deal.reference, error }),
    );
  });

  on(
    'transaction.reversed',
    'whatsapp-announce-deletion',
    async ({ transactionId, reversalId }) => {
      const [deal, reversal] = await Promise.all([
        prisma.transaction.findUnique({ where: { id: transactionId }, select: DEAL_SELECT }),
        prisma.transaction.findUnique({
          where: { id: reversalId },
          select: { reverseReason: true, createdBy: { select: { fullNameAr: true } } },
        }),
      ]);
      if (!deal || !(await settings.getBoolean('whatsapp.enabled'))) return;
      // Marked where it went out, whichever group that was: the message itself says it is gone.
      if (await settings.getBoolean('whatsapp.cancelMark')) await markCancelled(deal);
      // Said in words too, unless the office chose the mark alone.
      if (!(await settings.getBoolean('whatsapp.cancelMessage'))) return;
      // A deal the group never heard of is not deleted in front of it either.
      if (
        deal.unannounced ||
        !announced({ type: deal.type, bankPayout: deal.payoutBankAmount > 0n, bankIntake: deal.intakeBrokerAmount > 0n })
      ) {
        return;
      }
      const group = await target(deal.type);
      if (!group) return;
      await sendText(
        group,
        composeDeletion(
          deal,
          reversal?.createdBy?.fullNameAr ?? null,
          reversal?.reverseReason ?? null,
        ),
      ).catch((error) =>
        log.warn('Could not announce a deletion', { reference: deal.reference, error }),
      );

      const copyGroup = await copyTarget(deal.type);
      const cancelled = copyGroup ? composeCopyCancelled(deal) : null;
      if (copyGroup && cancelled) {
        await sendText(copyGroup, cancelled).catch((error) =>
          log.warn('Could not cancel a deal’s copy', { reference: deal.reference, error }),
        );
      }
    },
  );
}

/**
 * A deal's messages to its groups: the deal itself, and its number and sum to
 * the copy group. Sent late — by hand, after WhatsApp was down — each opens
 * with when the deal was recorded, so the group does not take it for a new one.
 */
async function sendDealMessages(transactionId: string, late?: { at: Date; main: boolean; copy: boolean }) {
  const lateLine = late
    ? `⏱️ أُرسلت متأخرة — سُجّلت الساعة ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(late.at)}`
    : null;
  const marked = <T extends Shareable>(message: T): T => (lateLine ? { ...message, text: `${lateLine}\n${message.text}` } : message);
  if (!late || late.main) {
    await announceDeal(transactionId, {
      target,
      // The deal in full when the office asks for it; the transfers group's copy keeps its plain lines.
      load: async (id) => {
        const message = await shareable(id, 'ar');
        return marked(message.detailText ? { ...message, text: message.detailText } : message);
      },
      send: sendText,
      photos: dealPhotos,
      sendPhoto: (jid, photo, caption, quoted) =>
        sendImage(jid, Buffer.from(photo.data), caption, quoted, photo.mimeType),
      remember: async (id, chat, messageId) => {
        await prisma.transaction.update({
          where: { id },
          data: { announcedChat: chat, announcedMessageId: messageId },
        });
      },
    });
  }
  if (!late || late.copy) {
    await copyNumberAndSum(transactionId, {
      target: copyTarget,
      load: async (id) => marked(await shareable(id, 'ar')),
      send: sendText,
      photos: dealPhotos,
      sendPhoto: (jid, photo, caption, quoted) =>
        sendImage(jid, Buffer.from(photo.data), caption, quoted, photo.mimeType),
      remember: async (id, chat, messageId) => {
        await prisma.transaction.update({
          where: { id },
          data: { copyChat: chat, copyMessageId: messageId },
        });
      },
    });
  }
}

export interface UnsentDeal {
  id: string;
  reference: string;
  kind: string;
  createdAt: string;
  teller: string | null;
  gave: string;
  took: string;
  /** The group it should have gone to, by name where known. */
  group: string;
}

/** The names the office gave its groups, by id. */
async function groupNames(): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const mainId = (await settings.getString('whatsapp.groupId')).trim();
  if (mainId) names.set(mainId, (await settings.getString('whatsapp.groupName')).trim() || mainId);
  for (const route of Object.values(parseRoutes(await settings.getString('whatsapp.groupRoutes')))) {
    if (route?.id) names.set(route.id, route.name || route.id);
  }
  return names;
}

/**
 * Deals of the last days whose message never reached their group — recorded
 * while WhatsApp was down, so skipped then. Only deals the office announces,
 * and still standing: one deleted since is not sent.
 */
export async function unsentDeals(hours = 72): Promise<UnsentDeal[]> {
  if (!(await settings.getBoolean('whatsapp.enabled'))) return [];
  const deals = await prisma.transaction.findMany({
    where: {
      createdAt: { gte: new Date(Date.now() - hours * 3_600_000) },
      status: { in: ['POSTED', 'PENDING_TRANSFER'] },
      reversalOfId: null,
      unannounced: false,
      announcedMessageId: null,
    },
    orderBy: { createdAt: 'asc' },
    take: 500,
    select: {
      id: true,
      reference: true,
      type: true,
      createdAt: true,
      fromAmount: true,
      fromCurrency: true,
      toAmount: true,
      toCurrency: true,
      payoutBankAmount: true,
      intakeBrokerAmount: true,
      createdBy: { select: { fullNameAr: true } },
    },
  });
  const routes = parseRoutes(await settings.getString('whatsapp.groupRoutes'));
  const main = (await settings.getString('whatsapp.groupId')).trim();
  const names = await groupNames();
  return deals
    .filter((deal) => announced({ type: deal.type, bankPayout: deal.payoutBankAmount > 0n, bankIntake: deal.intakeBrokerAmount > 0n }))
    .map((deal) => ({ deal, group: groupFor(deal.type, routes, main) }))
    .filter(({ group }) => Boolean(group))
    .map(({ deal, group }) => ({
      id: deal.id,
      reference: deal.reference,
      kind: kindLabel(deal.type),
      createdAt: deal.createdAt.toISOString(),
      teller: deal.createdBy?.fullNameAr ?? null,
      gave: `${figure(deal.fromAmount)} ${deal.fromCurrency}`,
      took: `${figure(deal.toAmount)} ${deal.toCurrency}`,
      group: names.get(group) ?? group,
    }));
}

/** Sent once, a little after a number comes back; a second return meanwhile waits for it. */
let catchUp: ReturnType<typeof setTimeout> | null = null;

/**
 * A number back after being down: half a minute later, once it has settled,
 * the deals of the last twelve hours never sent go to their groups, marked
 * late. Deals of the last two minutes are left to their own sending.
 */
export function catchUpAfterReconnect(): void {
  if (catchUp) return;
  catchUp = setTimeout(() => {
    void (async () => {
      try {
        const due = (await unsentDeals(12)).filter((deal) => Date.now() - new Date(deal.createdAt).getTime() > 2 * 60_000);
        if (due.length === 0) return;
        log.info('Sending the deals missed while WhatsApp was down', { count: due.length });
        let sent = 0;
        for (const [index, deal] of due.entries()) {
          if (!isLinked()) break;
          if (index > 0) await new Promise((resolve) => setTimeout(resolve, 1_500));
          if ((await resendDeal(deal.id).catch(() => 'FAILED')) === 'SENT') sent += 1;
        }
        log.info('Deals missed while WhatsApp was down were sent', { sent, of: due.length });
      } catch (error) {
        log.warn('Could not send the deals missed while WhatsApp was down', { error });
      } finally {
        catchUp = null;
      }
    })();
  }, 30_000);
}

/** One deal sent at a time, so a double press never sends it twice. */
const resending = new Set<string>();

/** A deal never sent, sent now to its group (and its copy group), marked late. */
export async function resendDeal(transactionId: string): Promise<'SENT' | 'ALREADY' | 'GONE' | 'FAILED'> {
  if (resending.has(transactionId)) return 'ALREADY';
  resending.add(transactionId);
  try {
    const deal = await prisma.transaction.findUnique({
      where: { id: transactionId },
      select: { status: true, unannounced: true, announcedMessageId: true, copyMessageId: true, createdAt: true },
    });
    if (!deal || deal.status === 'REVERSED' || deal.unannounced) return 'GONE';
    if (deal.announcedMessageId) return 'ALREADY';
    await sendDealMessages(transactionId, { at: deal.createdAt, main: true, copy: !deal.copyMessageId });
    const after = await prisma.transaction.findUnique({ where: { id: transactionId }, select: { announcedMessageId: true } });
    return after?.announcedMessageId ? 'SENT' : 'FAILED';
  } finally {
    resending.delete(transactionId);
  }
}
