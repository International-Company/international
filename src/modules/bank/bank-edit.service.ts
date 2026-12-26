import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import { updateDetails, type Actor } from '@/modules/exchange/transaction.service';
import { editSent, replyToSent } from '@/modules/whatsapp/whatsapp.service';
import { canWorkDesk } from './bank.service';
import { BANK_EXECUTE } from './bank-desk';
import { assertNotMerged } from './bank-merge.service';
import { correctionText, mergedText, type MergedPart } from './merge-text';
import { messageIdOf } from './request-parts';

const log = createLogger('bank:edit');

/** WhatsApp lets a message be edited for 15 minutes; a little short of it, to be sure. */
const EDIT_WINDOW_MS = 13 * 60_000;

/**
 * A waiting transfer's name, number or bank put right from the bank desk, and
 * WhatsApp told: the deal's own messages as any edit of a deal tells them, and
 * every copy the office passed on to another group answered with the right
 * details, so whoever carries it out there reads them.
 */

export interface DeskEdit {
  name: string | null;
  account: string;
  channel: string | null;
}

type Named = Actor & { name: string };

/** Under each copy the office passed on of a transfer's message: the details put right. */
export async function correctCopies(chat: string | null, waId: string | null, text: string) {
  if (!chat || !waId) return;
  const copies = await prisma.groupForward.findMany({
    where: { sourceChat: chat, sourceWaId: waId, targetWaId: { not: null }, reactor: null },
    select: { targetChat: true, targetWaId: true },
  });
  for (const copy of copies) {
    await replyToSent(copy.targetChat, copy.targetWaId!, text).catch((error) =>
      log.warn('Could not correct a passed-on copy of a transfer', { error }),
    );
  }
}

/** A deal's transfer details put right while it waits, as the desk sees them. */
export async function editDeskDeal(id: string, input: DeskEdit, actor: Named) {
  if (!canWorkDesk(actor)) throw errors.forbidden(BANK_EXECUTE);
  const account = input.account.trim();
  if (!account) throw errors.validation([{ path: 'account', message: 'Say where it goes' }]);
  await assertNotMerged('deal', id);
  const row = await prisma.transaction.findUnique({
    where: { id },
    select: {
      status: true,
      type: true,
      payoutBankAmount: true,
      toCurrency: true,
      customerId: true,
      recipientName: true,
      counterpartyName: true,
      payoutAccount: true,
      payoutBankChannel: true,
      copyChat: true,
      copyMessageId: true,
      announcedChat: true,
      announcedMessageId: true,
    },
  });
  if (!row) throw errors.notFound('Transaction', id);
  if (row.status !== 'PENDING_TRANSFER' || row.payoutBankAmount <= 0n) {
    throw errors.conflict('It is not waiting on a transfer', 'errors.notPendingTransfer');
  }
  const received = row.type === 'REMITTANCE_IN' || row.type === 'PAYPAL_IN';
  const name = input.name?.trim() || null;
  const channel = input.channel?.trim() || null;
  /*
   * The name is the one the transfer goes to: a remittance's recipient, or the
   * customer's own name typed on the deal. A registered customer's name is
   * theirs, changed on their card, not here.
   */
  const nameField = received ? 'recipientName' : row.customerId ? null : 'counterpartyName';
  const before = received ? row.recipientName : row.counterpartyName;
  const patch = {
    payoutAccount: account,
    payoutBankChannel: channel,
    ...(nameField && name !== before ? { [nameField]: name } : {}),
  };
  if (account === row.payoutAccount && channel === row.payoutBankChannel && !(nameField && name !== before)) {
    return { id, changed: false };
  }
  // The desk puts the transfer's details right as the manager would; nothing else of the deal.
  await updateDetails(id, patch, { ...actor, permissions: [...actor.permissions, 'exchange.transaction.edit'] });

  const place = row.copyChat ? { chat: row.copyChat, waId: row.copyMessageId } : { chat: row.announcedChat, waId: row.announcedMessageId };
  const shownName = nameField ? name : null;
  await correctCopies(
    place.chat,
    place.waId,
    correctionText({ name: shownName, account, channel, amount: row.payoutBankAmount, currency: row.toCurrency }),
  );
  log.info('A waiting transfer’s details were put right from the desk');
  return { id, changed: true };
}

/**
 * A group's request put right: the copies passed on are answered with the
 * right details, and a merged transfer's own message — the office's — is
 * rewritten in place while WhatsApp allows it, or answered once it does not.
 * The message a customer wrote is theirs and is left as it is.
 */
export async function tellRequestEdited(id: string) {
  const row = await prisma.bankRequest.findUnique({ where: { id } });
  if (!row) return;
  const waId = messageIdOf(row.waId);
  const fields = { name: row.name, account: row.account, channel: row.channel, amount: row.amount, currency: row.currency };
  const merge = await prisma.bankMerge.findFirst({ where: { requestId: id, undoneAt: null }, include: { members: true } });
  if (merge) {
    const parts: MergedPart[] = [];
    for (const member of merge.members) {
      if (member.kind === 'deal') {
        const deal = await prisma.transaction.findUnique({ where: { id: member.refId }, select: { reference: true } });
        parts.push({ label: deal?.reference ?? '', amount: member.amount });
      } else {
        const asked = await prisma.bankRequest.findUnique({ where: { id: member.refId }, select: { senderName: true } });
        parts.push({ label: asked?.senderName ? `طلب ${asked.senderName}` : 'طلب من القروب', amount: member.amount });
      }
    }
    const text = mergedText({ name: row.name, account: row.account, channel: row.channel, currency: row.currency, parts });
    let edited = false;
    if (Date.now() - row.createdAt.getTime() < EDIT_WINDOW_MS) {
      edited = await editSent(row.chat, waId, text).then(
        () => true,
        (error) => {
          log.warn('Could not edit a merged transfer’s message; correcting it in a reply', { error });
          return false;
        },
      );
    }
    if (!edited) {
      await replyToSent(row.chat, waId, correctionText(fields)).catch((error) =>
        log.warn('Could not correct a merged transfer’s message', { error }),
      );
    }
    await prisma.bankRequest.update({ where: { id }, data: { text } });
  }
  await correctCopies(row.chat, waId, correctionText(fields));
}
