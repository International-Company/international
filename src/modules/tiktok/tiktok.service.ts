import 'server-only';
import { prisma } from '@/core/db/prisma';
import * as settings from '@/modules/settings/settings.service';
import { errors } from '@/core/errors/app-error';
import { normalizeDigits } from '@/core/money/money';
import { emitAsync } from '@/core/events/bus';
import * as audit from '@/modules/audit/audit.service';
import { transferChannels } from '@/modules/exchange/machine.service';
import { readProofImage } from '@/modules/exchange/proof-image';
import type { Actor } from '@/modules/exchange/transaction.service';
import { formatAmount, formatFigure } from '@/modules/whatsapp/report-command';
import { rateText, tiktokPayout, tiktokTotals, parseTiktokRecipients } from './tiktok-message';

/**
 * TikTok withdrawals, written down: a photo, who it is for, how it is sent, the
 * dollars withdrawn and the shekels handed over for them.
 *
 * Kept apart from the transactions because it moves no balance. The drawers and
 * the count know nothing of it, so a record here can never put them out.
 */

export const MAX_NAME = 200;

/** Photos a withdrawal may carry beyond its first. */
export const MAX_EXTRA_PHOTOS = 4;

/** Each further photo read and checked before anything is written. */
function readExtras(photos: string[] | undefined) {
  const list = (photos ?? []).filter(Boolean);
  if (list.length > MAX_EXTRA_PHOTOS) {
    throw errors.precondition('Too many photos', 'errors.proofTooMany', { maximum: MAX_EXTRA_PHOTOS });
  }
  return list.map((photo) => {
    const image = readProofImage(photo);
    if (typeof image === 'string') throw errors.precondition('That photo cannot be kept', image);
    return image;
  });
}

const seesAll = (actor: Actor) => actor.permissions.includes('exchange.transaction.viewAll');

export async function record(
  input: {
    /** Whom it is sent to, by the name set on the WhatsApp panel. */
    recipient?: string | null;
    amount: bigint;
    rate: bigint;
    account: string;
    beneficiaryName: string;
    channel: string;
    photo: string;
    /** The pounds the photo shows, when the teller typed them. */
    egpAmount?: bigint | null;
    /** How it is handed over: by transfer (the default), in notes, or part of each. */
    payVia?: 'TRANSFER' | 'CASH' | 'SPLIT';
    /** Split: the part sent by transfer; the rest is notes. */
    transferPart?: bigint | null;
    /** Photos beyond the first — the transfer's receipt, say — as base64. */
    extraPhotos?: string[];
  },
  actor: Actor,
) {
  const payVia = input.payVia ?? 'TRANSFER';
  if (input.amount <= 0n) {
    throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  }
  const payoutAmount = tiktokPayout(input.amount, input.rate);
  if (input.rate <= 0n || payoutAmount <= 0n) {
    throw errors.precondition('Give the price', 'errors.tiktokRateRequired');
  }
  const account = normalizeDigits(input.account).trim();
  // Paid in notes there is nowhere to send it: the number is kept only if given.
  if (!account && payVia !== 'CASH') {
    throw errors.precondition('Say where it goes', 'errors.tiktokAccountRequired');
  }
  const beneficiaryName = input.beneficiaryName.trim();
  if (!beneficiaryName) {
    throw errors.precondition('Say who it is for', 'errors.tiktokNameRequired');
  }
  const channel = payVia === 'CASH' ? '' : input.channel.trim();
  if (payVia !== 'CASH' && !(await transferChannels()).includes(channel)) {
    throw errors.precondition(
      `${channel} is not an account the counter offers`,
      'errors.transferChannelUnknown',
      { channel },
    );
  }
  // What goes in notes: all of it, the rest of a split, or nothing.
  let cashAmount = 0n;
  if (payVia === 'CASH') cashAmount = payoutAmount;
  if (payVia === 'SPLIT') {
    const sent = input.transferPart ?? 0n;
    if (sent <= 0n || sent >= payoutAmount) {
      throw errors.precondition(
        'The part paid by transfer must be above nothing and below the whole sum',
        'errors.intakeSplitInvalid',
      );
    }
    cashAmount = payoutAmount - sent;
  }
  const egpAmount = input.egpAmount && input.egpAmount > 0n ? input.egpAmount : null;
  // Whom it goes to: one of the names the office set, when it set any.
  const recipients = parseTiktokRecipients(await settings.getString('whatsapp.tiktokRecipients'));
  const recipient = input.recipient?.trim() || null;
  if (recipients.length > 0 && !recipients.some((entry) => entry.name === recipient)) {
    throw errors.precondition('Say whom it is sent to', 'errors.tiktokRecipientRequired');
  }
  const image = readProofImage(input.photo);
  if (typeof image === 'string') throw errors.precondition('That photo cannot be kept', image);
  const extras = readExtras(input.extraPhotos);

  const row = await prisma.tiktokWithdrawal.create({
    data: {
      currency: 'USD',
      amount: input.amount,
      rate: input.rate,
      payoutAmount,
      cashAmount,
      egpAmount,
      account,
      beneficiaryName,
      channel,
      recipient: recipients.length > 0 ? recipient : null,
      mimeType: image.mimeType,
      size: image.bytes.length,
      data: new Uint8Array(image.bytes),
      createdById: actor.id,
      photos: {
        create: extras.map((extra) => ({
          mimeType: extra.mimeType,
          size: extra.bytes.length,
          data: new Uint8Array(extra.bytes),
          createdById: actor.id,
        })),
      },
    },
    select: { id: true },
  });
  const figure = `${formatAmount({ currency: 'USD', amount: input.amount })} = ${formatAmount({ currency: 'ILS', amount: payoutAmount })}`;
  await audit.record({
    action: 'CREATE',
    module: 'tiktok',
    entityType: 'TiktokWithdrawal',
    entityId: row.id,
    summaryEn: `Recorded a TikTok withdrawal of ${figure}`,
    summaryAr: `تسجيل سحب تيكتوك بمبلغ ${figure}`,
    actor,
  });
  emitAsync('tiktok.recorded', { withdrawalId: row.id });
  return { id: row.id };
}

/** The latest that stand, without their photos: a teller's own, or everyone's for a manager. */
export async function list(actor: Actor) {
  const rows = await prisma.tiktokWithdrawal.findMany({
    where: { deletedAt: null, ...(seesAll(actor) ? {} : { createdById: actor.id }) },
    orderBy: { createdAt: 'desc' },
    take: 30,
    select: {
      id: true,
      currency: true,
      amount: true,
      rate: true,
      payoutAmount: true,
      egpAmount: true,
      account: true,
      beneficiaryName: true,
      channel: true,
      cashAmount: true,
      createdAt: true,
      createdBy: { select: { fullNameAr: true, fullNameEn: true } },
      photos: { select: { id: true }, orderBy: { createdAt: 'asc' } },
    },
  });
  return rows.map(({ amount, rate, payoutAmount, egpAmount, cashAmount, ...row }) => ({
    ...row,
    // How it went, where the bank would be: in notes, or split.
    channel:
      cashAmount >= payoutAmount && cashAmount > 0n
        ? 'نقدي'
        : cashAmount > 0n
          ? `${row.channel} + نقدي`
          : row.channel,
    amountText: formatFigure(amount),
    // Nothing for a record from before the shekels.
    rateText: rate > 0n ? rateText(rate) : null,
    payoutText: payoutAmount > 0n ? formatFigure(payoutAmount) : null,
    egpText: egpAmount ? formatFigure(egpAmount) : null,
  }));
}

/**
 * The teller's own withdrawals in a period, for their daily count. Like a deal
 * undone there, a deleted one stays in the list, marked, and out of the totals.
 */
export async function ownDay(input: { from: Date; to: Date }, actor: Actor) {
  const found = await prisma.tiktokWithdrawal.findMany({
    where: { createdById: actor.id, createdAt: { gte: input.from, lte: input.to } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      currency: true,
      amount: true,
      rate: true,
      payoutAmount: true,
      account: true,
      beneficiaryName: true,
      channel: true,
      createdAt: true,
      deletedAt: true,
    },
  });
  const rows = found.map(({ deletedAt, ...row }) => ({ ...row, deleted: deletedAt !== null }));
  const totals = tiktokTotals(rows);
  return {
    count: totals.count,
    withdrawn: totals.withdrawn.map(({ currency, amount }) => ({
      currency,
      amount: amount.toString(),
    })),
    paid: totals.paid.toString(),
    entries: rows.map(({ amount, rate, payoutAmount, createdAt, ...row }) => ({
      ...row,
      at: createdAt.toISOString(),
      amount: amount.toString(),
      rate: rate > 0n ? rateText(rate) : null,
      payout: payoutAmount.toString(),
    })),
  };
}

async function reachable(id: string, actor: Actor) {
  const row = await prisma.tiktokWithdrawal.findFirst({
    where: { id, deletedAt: null, ...(seesAll(actor) ? {} : { createdById: actor.id }) },
    select: { id: true, mimeType: true, data: true, amount: true, currency: true },
  });
  if (!row) throw errors.notFound('TiktokWithdrawal', id);
  return row;
}

export const readPhoto = reachable;

/** A further photo of a withdrawal, to whoever may see the withdrawal. */
export async function readExtraPhoto(id: string, photoId: string, actor: Actor) {
  await reachable(id, actor);
  const photo = await prisma.tiktokPhoto.findFirst({
    where: { id: photoId, withdrawalId: id },
    select: { mimeType: true, data: true },
  });
  if (!photo) throw errors.notFound('TiktokPhoto', photoId);
  return photo;
}

/** A further photo attached afterwards: the transfer's receipt, once it went. Told to the group. */
export async function addPhoto(id: string, photo: string, actor: Actor) {
  await reachable(id, actor);
  const count = await prisma.tiktokPhoto.count({ where: { withdrawalId: id } });
  if (count >= MAX_EXTRA_PHOTOS) {
    throw errors.precondition('Too many photos', 'errors.proofTooMany', { maximum: MAX_EXTRA_PHOTOS });
  }
  const [image] = readExtras([photo]);
  const row = await prisma.tiktokPhoto.create({
    data: {
      withdrawalId: id,
      mimeType: image!.mimeType,
      size: image!.bytes.length,
      data: new Uint8Array(image!.bytes),
      createdById: actor.id,
    },
    select: { id: true },
  });
  await audit.record({
    action: 'UPDATE',
    module: 'tiktok',
    entityType: 'TiktokWithdrawal',
    entityId: id,
    summaryEn: 'Attached a further photo to a TikTok withdrawal',
    summaryAr: 'إرفاق صورة إضافية بسحب تيكتوك',
    actor,
  });
  emitAsync('tiktok.photoAdded', { withdrawalId: id, photoId: row.id });
  return { id: row.id };
}

/** One withdrawal that stands, for its receipt: to whoever may see it, recorded as printed. */
export async function forReceipt(id: string, actor: Actor) {
  const row = await prisma.tiktokWithdrawal.findFirst({
    where: { id, deletedAt: null, ...(seesAll(actor) ? {} : { createdById: actor.id }) },
    select: {
      id: true,
      currency: true,
      amount: true,
      rate: true,
      payoutAmount: true,
      cashAmount: true,
      egpAmount: true,
      account: true,
      channel: true,
      beneficiaryName: true,
      createdAt: true,
      createdBy: { select: { fullNameAr: true, fullNameEn: true } },
    },
  });
  if (!row) return null;
  await audit.record({
    action: 'PRINT',
    module: 'tiktok',
    entityType: 'TiktokWithdrawal',
    entityId: id,
    summaryEn: `Printed the receipt of a TikTok withdrawal of ${formatAmount({ currency: row.currency, amount: row.amount })}`,
    summaryAr: `طباعة إيصال سحب تيكتوك بمبلغ ${formatAmount({ currency: row.currency, amount: row.amount })}`,
    actor,
  });
  return { ...row, number: tiktokReceiptNumber(row.id, row.createdAt) };
}

/** The number a TikTok receipt carries: its day, and the end of its record's id. */
export function tiktokReceiptNumber(id: string, createdAt: Date): string {
  const day = createdAt.toISOString().slice(0, 10).replace(/-/g, '');
  return `TT-${day}-${id.slice(-6).toUpperCase()}`;
}

/** Taken back by whoever may reverse a deal. The row stays, for the audit trail. */
export async function remove(id: string, actor: Actor) {
  if (!actor.permissions.includes('exchange.transaction.reverse')) {
    throw errors.forbidden('exchange.transaction.reverse');
  }
  const row = await reachable(id, actor);
  await prisma.tiktokWithdrawal.update({
    where: { id },
    data: { deletedAt: new Date(), deletedById: actor.id },
  });
  const figure = formatAmount({ currency: row.currency, amount: row.amount });
  await audit.record({
    action: 'DELETE',
    module: 'tiktok',
    entityType: 'TiktokWithdrawal',
    entityId: id,
    summaryEn: `Deleted a TikTok withdrawal of ${figure}`,
    summaryAr: `حذف سحب تيكتوك بمبلغ ${figure}`,
    actor,
  });
  emitAsync('tiktok.deleted', { withdrawalId: id, by: actor.name });
  return { id };
}

/** What the edit form starts from: the withdrawal as it stands, and the choices it can take. */
export async function editFacts(id: string, actor: Actor) {
  if (!actor.permissions.includes('exchange.transaction.reverse')) {
    throw errors.forbidden('exchange.transaction.reverse');
  }
  const row = await prisma.tiktokWithdrawal.findFirst({
    where: { id, deletedAt: null },
    select: {
      amount: true,
      rate: true,
      payoutAmount: true,
      cashAmount: true,
      egpAmount: true,
      account: true,
      beneficiaryName: true,
      channel: true,
      recipient: true,
      sentAt: true,
    },
  });
  if (!row) throw errors.notFound('TiktokWithdrawal', id);
  const recipients = parseTiktokRecipients(await settings.getString('whatsapp.tiktokRecipients')).map((entry) => entry.name);
  return {
    amount: row.amount.toString(),
    rate: row.rate.toString(),
    payoutAmount: row.payoutAmount.toString(),
    cashAmount: row.cashAmount.toString(),
    egpAmount: row.egpAmount?.toString() ?? null,
    account: row.account,
    beneficiaryName: row.beneficiaryName,
    channel: row.channel,
    recipient: row.recipient,
    channels: await transferChannels(),
    recipients,
    refusal: row.sentAt ? 'errors.tiktokEditSent' : null,
  };
}

/**
 * A withdrawal's details put right in place, by whoever may reverse a deal.
 *
 * A withdrawal moves no drawer, so nothing is reversed: the row is changed and
 * the audit log keeps both versions. Refused once the bank desk sent its
 * transfer — the money has left at the old figures. The groups are told by the
 * edit mark and a correction under the message, and the bank group's copy is
 * rewritten while WhatsApp allows it.
 */
export async function edit(
  id: string,
  input: {
    amount: bigint;
    rate: bigint;
    account: string;
    beneficiaryName: string;
    channel: string;
    egpAmount?: bigint | null;
    payVia?: 'TRANSFER' | 'CASH' | 'SPLIT';
    transferPart?: bigint | null;
    recipient?: string | null;
  },
  actor: Actor,
) {
  if (!actor.permissions.includes('exchange.transaction.reverse')) {
    throw errors.forbidden('exchange.transaction.reverse');
  }
  const before = await prisma.tiktokWithdrawal.findFirst({ where: { id, deletedAt: null } });
  if (!before) throw errors.notFound('TiktokWithdrawal', id);
  if (before.sentAt) throw errors.precondition('Its transfer was already sent', 'errors.tiktokEditSent');

  // Checked as when it was recorded.
  const payVia = input.payVia ?? 'TRANSFER';
  if (input.amount <= 0n) throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  const payoutAmount = tiktokPayout(input.amount, input.rate);
  if (input.rate <= 0n || payoutAmount <= 0n) throw errors.precondition('Give the price', 'errors.tiktokRateRequired');
  const account = normalizeDigits(input.account).trim();
  if (!account && payVia !== 'CASH') throw errors.precondition('Say where it goes', 'errors.tiktokAccountRequired');
  const beneficiaryName = input.beneficiaryName.trim();
  if (!beneficiaryName) throw errors.precondition('Say who it is for', 'errors.tiktokNameRequired');
  const channel = payVia === 'CASH' ? '' : input.channel.trim();
  if (payVia !== 'CASH' && channel !== before.channel && !(await transferChannels()).includes(channel)) {
    throw errors.precondition(`${channel} is not an account the counter offers`, 'errors.transferChannelUnknown', { channel });
  }
  let cashAmount = 0n;
  if (payVia === 'CASH') cashAmount = payoutAmount;
  if (payVia === 'SPLIT') {
    const sent = input.transferPart ?? 0n;
    if (sent <= 0n || sent >= payoutAmount) {
      throw errors.precondition('The part paid by transfer must be above nothing and below the whole sum', 'errors.intakeSplitInvalid');
    }
    cashAmount = payoutAmount - sent;
  }
  const egpAmount = input.egpAmount && input.egpAmount > 0n ? input.egpAmount : null;
  const recipients = parseTiktokRecipients(await settings.getString('whatsapp.tiktokRecipients'));
  const recipient = input.recipient?.trim() || null;
  if (recipients.length > 0 && recipient !== before.recipient && !recipients.some((entry) => entry.name === recipient)) {
    throw errors.precondition('Say whom it is sent to', 'errors.tiktokRecipientRequired');
  }
  const next = {
    amount: input.amount,
    rate: input.rate,
    payoutAmount,
    cashAmount,
    egpAmount,
    account,
    beneficiaryName,
    channel,
    recipient: recipients.length > 0 ? recipient : before.recipient,
  };
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter((key) => next[key] !== before[key]);
  if (changed.length === 0) throw errors.precondition('Nothing to correct', 'errors.correctNothing');

  await prisma.tiktokWithdrawal.update({ where: { id }, data: next });

  const shown = (row: { amount: bigint; payoutAmount: bigint }) =>
    `${formatAmount({ currency: 'USD', amount: row.amount })} = ${formatAmount({ currency: 'ILS', amount: row.payoutAmount })}`;
  const plain = (row: Record<string, unknown>) =>
    Object.fromEntries(changed.map((key) => [key, typeof row[key] === 'bigint' ? (row[key] as bigint).toString() : (row[key] ?? null)]));
  await audit.record({
    action: 'UPDATE',
    module: 'tiktok',
    entityType: 'TiktokWithdrawal',
    entityId: id,
    summaryEn: `Edited a TikTok withdrawal: ${shown(before)} to ${shown(next)}`,
    summaryAr: `تعديل سحب تيكتوك: ${shown(before)} إلى ${shown(next)}`,
    actor,
    before: plain(before as unknown as Record<string, unknown>),
    after: plain(next as unknown as Record<string, unknown>),
  });
  emitAsync('tiktok.edited', {
    withdrawalId: id,
    before: {
      payoutAmount: before.payoutAmount.toString(),
      cashAmount: before.cashAmount.toString(),
      account: before.account,
      channel: before.channel,
      beneficiaryName: before.beneficiaryName,
      recipient: before.recipient,
    },
  });
  return { id, changed };
}
