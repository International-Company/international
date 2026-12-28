import 'server-only';
import { prisma, withTransaction, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { emitAsync } from '@/core/events/bus';
import { createLogger } from '@/core/logger/logger';
import { MONEY_FACTOR, toDecimalString } from '@/core/money/money';
import * as audit from '@/modules/audit/audit.service';
import { transferChannels } from './machine.service';
import { quoteExchange } from './rates.service';
import { record, reverse, type Actor, type RecordedTransaction } from './transaction.service';
import { isReceivedRemittance, isRemittanceType, type TransactionType } from './transaction-types';

/**
 * A remittance's figures put right, by the manager alone.
 *
 * The same two steps the USDT correction takes, and the same promise: the old
 * deal is reversed and a new one recorded at the right figures, together or not
 * at all, on the same teller's account. Its photos are copied to the new deal
 * and stay on the old one too; the notice it came from follows it. The groups
 * hear what they hear when a manager reverses and records again by hand.
 *
 * Sent: what the customer paid, and what the correspondent is owed.
 * Received: what the correspondent credited, what the customer was paid, and
 * how — notes, a transfer to a bank or wallet, or part of each.
 *
 * Refused once its transfer was sent, or part of it: the money has left, and a
 * new deal would ask for it again.
 */

const log = createLogger('exchange:remittance-correction');

export interface RemittanceCorrection {
  /** Sent: what the customer paid. Received: what the correspondent credited. */
  fromAmount: bigint;
  /** Sent: the correspondent's price; null to leave it still to be written. Received: what is paid out. */
  toAmount: bigint | null;
  /** Received only: the part sent by transfer, the bank or wallet, and the account. */
  payout?: { bank: bigint; channel: string | null; account: string | null };
  /**
   * Sent only: the currency the customer really paid in, when it was written in
   * another. A sent remittance is one currency on both sides — what the customer
   * paid and what the correspondent is owed — so both move to it together.
   */
  currency?: string | null;
}

function refusalOf(deal: { type: string; status: string; reversalOfId: string | null; transferConfirmedAt: Date | null; pairedId?: string | null }): string | null {
  if (!isRemittanceType(deal.type)) return 'errors.correctNotHere';
  if (deal.reversalOfId) return 'errors.cannotReverseReversal';
  // Paid partly in other money: the remittance and its exchange stand or go together, so it is undone and sent again.
  if (deal.pairedId) return 'errors.correctPaired';
  if (deal.status !== 'POSTED' && deal.status !== 'PENDING_TRANSFER') return 'errors.notPosted';
  if (deal.transferConfirmedAt) return 'errors.ownReverseSent';
  return null;
}

async function partlyPaid(id: string, db: DbClient): Promise<boolean> {
  const [payment, proof] = await Promise.all([
    db.transferPayment.findFirst({ where: { kind: 'deal', refId: id }, select: { id: true } }),
    db.transactionProof.findFirst({ where: { transactionId: id, kind: 'TRANSFER' }, select: { id: true } }),
  ]);
  return Boolean(payment || proof);
}

/** What the form needs: the figures as they stand, the accounts to pay to, and whether it may be done. */
export async function remittanceFacts(id: string, db: DbClient = prisma) {
  const deal = await db.transaction.findUnique({ where: { id } });
  if (!deal) throw errors.notFound('Transaction', id);
  const paid = await partlyPaid(id, db);
  return {
    reference: deal.reference,
    type: deal.type,
    received: isReceivedRemittance(deal.type),
    fromCurrency: deal.fromCurrency,
    fromAmount: deal.fromAmount.toString(),
    toCurrency: deal.toCurrency,
    toAmount: deal.toAmount.toString(),
    pricePending: deal.pricePending,
    payout: {
      cash: deal.payoutCashAmount.toString(),
      bank: deal.payoutBankAmount.toString(),
      channel: deal.payoutBankChannel,
      account: deal.payoutAccount,
    },
    channels: await transferChannels(db),
    // What a sent one may be put into: the cash currencies a remittance is sent in. PayPal holds dollars only.
    currencies: isReceivedRemittance(deal.type)
      ? []
      : deal.type === 'PAYPAL_OUT'
        ? [{ code: 'USD', nameAr: 'دولار أمريكي', nameEn: 'US Dollar' }]
        : await db.currency.findMany({
            where: { isActive: true, kind: 'FIAT' },
            orderBy: { sortOrder: 'asc' },
            select: { code: true, nameAr: true, nameEn: true },
          }),
    refusal: refusalOf(deal) ?? (paid ? 'errors.correctPartlyPaid' : null),
  };
}

const money = (amount: bigint, currency: string) => `${toDecimalString(amount, 2)} ${currency}`;

export async function correctRemittance(
  id: string,
  input: RemittanceCorrection,
  actor: Actor,
  db: DbClient = prisma,
): Promise<RecordedTransaction> {
  if (!actor.permissions.includes('exchange.transaction.reverse')) {
    throw errors.forbidden('exchange.transaction.reverse');
  }

  const done = await withTransaction(async (tx) => {
    const original = await tx.transaction.findUnique({ where: { id } });
    if (!original) throw errors.notFound('Transaction', id);
    const refusal = refusalOf(original);
    if (refusal) throw errors.precondition(`This remittance cannot be corrected: ${refusal}`, refusal);
    if (await partlyPaid(id, tx)) throw errors.precondition('Part of its transfer was already sent', 'errors.correctPartlyPaid');

    const received = isReceivedRemittance(original.type);
    /*
     * The currency, put right on a sent one: both sides move to it. Checked as the
     * counter checks it when one is sent — a cash currency in use, dollars for PayPal.
     */
    const currency = (!received && input.currency?.trim().toUpperCase()) || original.fromCurrency;
    const currencyChanged = currency !== original.fromCurrency;
    if (currencyChanged) {
      if (original.type === 'PAYPAL_OUT' && currency !== 'USD') {
        throw errors.precondition('PayPal remittances are in dollars', 'errors.paypalDollarsOnly');
      }
      const known = await tx.currency.findFirst({ where: { code: currency, isActive: true, kind: 'FIAT' }, select: { code: true } });
      if (!known) throw errors.precondition(`${currency} is not a currency the counter takes`, 'errors.currencyNotAllowed', { currency });
    }
    const from = input.fromAmount;
    if (from <= 0n) throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
    const converted = original.toCurrency !== original.fromCurrency;

    let to: bigint;
    let pricePending = false;
    let intake: { cash: bigint; broker: bigint } | undefined;
    let payout: { cash: bigint; bank: bigint } | undefined;
    let payoutChannel: string | null = null;
    let payoutAccount: string | null = null;
    let profit: bigint;
    let rate = MONEY_FACTOR;

    if (!received) {
      // Sent: the price may still be unknown; the correspondent is then held at the whole sum, as when it was sent.
      // A price written in the old money is no figure in the new one: it is written again, or left pending.
      if (currencyChanged && input.toAmount === null && !original.pricePending) {
        throw errors.precondition('Write the correspondent’s price in the new currency', 'errors.correctCurrencyNeedsPrice');
      }
      pricePending = input.toAmount === null && original.pricePending;
      to = input.toAmount ?? (original.pricePending ? from : original.toAmount);
      if (to <= 0n) throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
      if (to > from) {
        throw errors.precondition(`Charging ${money(to, original.toCurrency)} to collect ${money(from, original.fromCurrency)} loses money`, 'errors.remittanceBelowCost');
      }
      profit = from - to;
      // How the customer paid stays as it was: notes, a transfer, or the same part by transfer.
      const wasBroker = original.intakeBrokerAmount;
      const wasCash = original.intakeCashAmount;
      if (wasBroker > 0n && wasCash === 0n) intake = { cash: 0n, broker: from };
      else if (wasBroker > 0n && currencyChanged) {
        // A part by transfer was a figure in the old money: it has no meaning in the new one.
        throw errors.precondition('A remittance paid partly by transfer keeps its currency', 'errors.correctSplitCurrency');
      } else if (wasBroker > 0n) {
        if (wasBroker >= from) {
          throw errors.precondition('The part paid by transfer must be below the whole sum', 'errors.intakeSplitInvalid');
        }
        intake = { cash: from - wasBroker, broker: wasBroker };
      }
    } else {
      to = input.toAmount ?? original.toAmount;
      if (to <= 0n) throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
      if (!converted && to > from) {
        throw errors.precondition(`Paying ${money(to, original.toCurrency)} against ${money(from, original.fromCurrency)} loses money`, 'errors.remittanceBelowCost');
      }
      // How it is paid: as asked, or the same way as before.
      const asked = input.payout;
      let bank: bigint;
      if (asked) {
        bank = asked.bank > 0n ? asked.bank : 0n;
      } else if (original.payoutBankAmount > 0n && original.payoutCashAmount === 0n) {
        bank = to;
      } else {
        bank = original.payoutBankAmount;
      }
      if (bank > to) throw errors.precondition('The transfer is more than what is paid out', 'errors.payoutDoesNotBalance');
      if (bank > 0n) {
        const channel = (asked ? asked.channel : original.payoutBankChannel)?.trim() || '';
        if (!channel) throw errors.precondition('Say where the transfer is going', 'errors.transferChannelRequired');
        if (asked && channel !== original.payoutBankChannel && !(await transferChannels(tx)).includes(channel)) {
          throw errors.precondition(`${channel} is not a destination the counter offers`, 'errors.transferChannelUnknown', { channel });
        }
        payoutChannel = channel;
        payoutAccount = (asked ? asked.account : original.payoutAccount)?.trim() || null;
      }
      payout = { cash: to - bank, bank };
      if (converted) {
        rate = (to * MONEY_FACTOR) / from;
        profit = await quoteExchange(original.fromCurrency, original.toCurrency, from, 'CASH', tx)
          .then((quote) => quote.toAmount + quote.profit - to)
          .catch(() => 0n);
      } else {
        profit = from - to;
      }
    }

    const sameFigures =
      !currencyChanged && from === original.fromAmount && to === original.toAmount && pricePending === original.pricePending;
    const samePayout =
      !received ||
      (payout!.bank === original.payoutBankAmount && payoutChannel === original.payoutBankChannel && payoutAccount === original.payoutAccount);
    if (sameFigures && samePayout) throw errors.precondition('Nothing to correct', 'errors.correctNothing');

    const before = `${money(original.fromAmount, original.fromCurrency)} ← ${money(original.toAmount, original.toCurrency)}`;
    const after = `${money(from, currencyChanged ? currency : original.fromCurrency)} ← ${money(to, currencyChanged ? currency : original.toCurrency)}`;
    const how = received && !samePayout
      ? ` — الدفع: ${payout!.bank > 0n ? `${money(payout!.bank, original.toCurrency)} تحويل ${payoutChannel ?? ''}${payoutAccount ? ` ${payoutAccount}` : ''}` : ''}${payout!.bank > 0n && payout!.cash > 0n ? ' + ' : ''}${payout!.cash > 0n ? `${money(payout!.cash, original.toCurrency)} نقداً` : ''}`
      : '';
    const reason = `تصحيح الحوالة: ${before} إلى ${after}${how}`;
    const reversed = await reverse(id, reason, actor, tx, { quiet: true, unconfirmed: true });

    const posted = await record(
      {
        type: original.type as TransactionType,
        branchId: original.branchId,
        fromCurrency: currencyChanged ? currency : original.fromCurrency,
        fromAmount: from,
        toCurrency: currencyChanged ? currency : original.toCurrency,
        toAmount: to,
        pricePending,
        intake,
        intakeChannel: original.intakeBankChannel,
        payout,
        payoutChannel,
        payoutAccount,
        rate,
        profitAmount: profit,
        customerId: original.customerId,
        counterpartyName: original.counterpartyName,
        counterpartyPhone: original.counterpartyPhone,
        deliveredAmount: original.deliveredAmount,
        deliveredUnit: original.deliveredUnit,
        recipientName: original.recipientName,
        recipientPhone: original.recipientPhone,
        recipientIdNumber: original.recipientIdNumber,
        notes: [original.notes, `مصحّحة من ${original.reference}`].filter(Boolean).join(' — '),
      },
      actor,
      tx,
      { createdBy: original.createdById, quiet: true, unannounced: original.unannounced },
    );

    await tx.transaction.update({ where: { id }, data: { correctedToId: posted.id } });

    // Its photos go with it — the payment, the beneficiary, the notice — and stay on the old one too.
    const photos = await tx.transactionProof.findMany({
      where: { transactionId: id, kind: { not: 'TRANSFER' } },
      orderBy: { createdAt: 'asc' },
      select: { kind: true, mimeType: true, size: true, data: true, createdById: true },
    });
    for (const photo of photos) {
      await tx.transactionProof.create({
        data: {
          transactionId: posted.id,
          kind: photo.kind,
          mimeType: photo.mimeType,
          size: photo.size,
          data: photo.data,
          createdById: photo.createdById,
        },
      });
    }

    // The notice it was taken from now names the new deal: its agent and its customer follow it there.
    await tx.remittanceNotice.updateMany({ where: { transactionId: id }, data: { transactionId: posted.id } });
    await tx.remittanceNotice.updateMany({ where: { extraTransactionId: id }, data: { extraTransactionId: posted.id } });

    await audit.record(
      {
        action: 'UPDATE',
        module: 'exchange',
        entityType: 'Transaction',
        entityId: posted.id,
        summaryEn: `Corrected remittance ${original.reference} as ${posted.reference}: ${before} to ${after}`,
        summaryAr: `تصحيح الحوالة ${original.reference} بالرقم ${posted.reference}: ${before} إلى ${after}${how}`,
        actor,
        before: {
          reference: original.reference,
          currency: original.fromCurrency,
          fromAmount: original.fromAmount.toString(),
          toAmount: original.toAmount.toString(),
          pricePending: original.pricePending,
          payoutCash: original.payoutCashAmount.toString(),
          payoutBank: original.payoutBankAmount.toString(),
          payoutChannel: original.payoutBankChannel,
          payoutAccount: original.payoutAccount,
        },
        after: {
          reference: posted.reference,
          currency: currencyChanged ? currency : original.fromCurrency,
          fromAmount: from.toString(),
          toAmount: to.toString(),
          pricePending,
          payoutCash: payout?.cash.toString() ?? null,
          payoutBank: payout?.bank.toString() ?? null,
          payoutChannel,
          payoutAccount,
        },
      },
      tx,
    );

    return { posted, reversalId: reversed.reversalId, type: original.type, from: original.reference, unannounced: original.unannounced };
  }, db);

  emitAsync('transaction.reversed', { transactionId: id, reversalId: done.reversalId, actorId: actor.id });
  emitAsync('transaction.posted', {
    transactionId: done.posted.id,
    reference: done.posted.reference,
    type: done.type,
    actorId: actor.id,
    unannounced: done.unannounced,
  });
  log.info('Remittance corrected', { from: done.from, to: done.posted.reference });
  return done.posted;
}
