import 'server-only';
import { prisma, withTransaction, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { emitAsync } from '@/core/events/bus';
import { createLogger } from '@/core/logger/logger';
import { MONEY_FACTOR, roundToDecimals, toDecimalString } from '@/core/money/money';
import { isPercentPair } from '@/modules/usdt/percent-payout';
import * as audit from '@/modules/audit/audit.service';
import { quoteExchange, type RateChannel } from './rates.service';
import { record, reverse, type Actor, type RecordedTransaction } from './transaction.service';
import type { TransactionType } from './transaction-types';
import { dividePayout, payoutFor, priceIsSane, profitAtSameMid, rateOf } from './deal-correction';

const log = createLogger('exchange:correction');

/** The deals whose figures can be put right this way. */
export const CORRECTABLE = ['USDT_RECEIVE'] as const;

export interface CorrectionInput {
  /** The money paid out: the same, or another. */
  toCurrency: string;
  /** The price per coin; at the deal's own when the money is the same. */
  rate: bigint;
  /** The coins, when not fixed by a transfer that arrived on the chain. */
  fromAmount?: bigint;
  /** What the customer is paid, when typed rather than the coins at the price. */
  toAmount?: bigint;
  /** The percentage taken off the price, as typed: kept in the deal's note. */
  percent?: string | null;
}

/** What a correction would come to, and whether the coins may change: for the form, before anything moves. */
export async function correctionFacts(id: string, db: DbClient = prisma) {
  const deal = await db.transaction.findUnique({ where: { id } });
  if (!deal) throw errors.notFound('Transaction', id);
  const [linked, paid] = await Promise.all([coinsFixed(id, db), partlyPaid(id, db)]);
  return {
    reference: deal.reference,
    type: deal.type,
    fromCurrency: deal.fromCurrency,
    fromAmount: deal.fromAmount,
    toCurrency: deal.toCurrency,
    toAmount: deal.toAmount,
    rate: deal.rate,
    coinsFixed: linked,
    refusal: refusalOf(deal) ?? (paid ? 'errors.correctPartlyPaid' : null),
  };
}

function refusalOf(deal: { type: string; status: string; reversalOfId: string | null; transferConfirmedAt: Date | null; pairedId?: string | null }): string | null {
  if (!(CORRECTABLE as readonly string[]).includes(deal.type)) return 'errors.correctNotHere';
  if (deal.reversalOfId) return 'errors.cannotReverseReversal';
  // Paid partly in other money: the remittance and its exchange stand or go together, so it is undone and sent again.
  if (deal.pairedId) return 'errors.correctPaired';
  if (deal.status !== 'POSTED' && deal.status !== 'PENDING_TRANSFER') return 'errors.notPosted';
  // Once the bank has sent it, the money has left: putting the figure right here would say it is still owed.
  if (deal.transferConfirmedAt) return 'errors.ownReverseSent';
  return null;
}

/**
 * Part of its transfer already sent — a payment read off a receipt, or the
 * receipt kept under it. Those stay with the deal they were sent for: a
 * correction would ask for the whole sum again, and it would be sent twice.
 */
async function partlyPaid(id: string, db: DbClient): Promise<boolean> {
  const [payment, proof] = await Promise.all([
    db.transferPayment.findFirst({ where: { kind: 'deal', refId: id }, select: { id: true } }),
    db.transactionProof.findFirst({ where: { transactionId: id, kind: 'TRANSFER' }, select: { id: true } }),
  ]);
  return Boolean(payment || proof);
}

/** The coins came from a transfer on the chain: what arrived is what arrived. */
async function coinsFixed(id: string, db: DbClient): Promise<boolean> {
  const [chain, request] = await Promise.all([
    db.chainTransaction.findFirst({ where: { OR: [{ linkedTransactionId: id }, { mergedTransactionId: id }] }, select: { id: true } }),
    db.usdtDepositRequest.findFirst({ where: { transactionId: id }, select: { id: true } }),
  ]);
  return Boolean(chain || request);
}

/**
 * A deal's payout put right — its money, its price, and the coins when they
 * were typed — the manager's call alone.
 *
 * Done as the two things the system already trusts, a reversal and a
 * recording, together or not at all, as `moveToTeller` does: the old deal's
 * drawers are put back and the new one moves them at its own figures, on the
 * same teller's account. The transfer on the chain and the counter's request
 * follow the new deal. Afterwards the group and the desk are told exactly what
 * they are told when the manager reverses a deal and records it again by hand:
 * the old one deleted, the new one to carry out.
 */
export async function correctDeal(id: string, input: CorrectionInput, actor: Actor, db: DbClient = prisma): Promise<RecordedTransaction> {
  if (!actor.permissions.includes('exchange.transaction.reverse')) {
    throw errors.forbidden('exchange.transaction.reverse');
  }
  const toCurrency = input.toCurrency.trim().toUpperCase();

  const done = await withTransaction(async (tx) => {
    const original = await tx.transaction.findUnique({ where: { id } });
    if (!original) throw errors.notFound('Transaction', id);
    const refusal = refusalOf(original);
    if (refusal) throw errors.precondition(`This deal cannot be corrected: ${refusal}`, refusal);
    if (await partlyPaid(id, tx)) throw errors.precondition('Part of its transfer was already sent', 'errors.correctPartlyPaid');

    const fixed = await coinsFixed(id, tx);
    const coins = input.fromAmount ?? original.fromAmount;
    if (coins <= 0n) throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
    if (fixed && coins !== original.fromAmount) {
      throw errors.precondition('The coins are what arrived on the chain', 'errors.correctCoinsFixed');
    }

    const currency = await tx.currency.findUnique({ where: { code: toCurrency }, select: { decimals: true, isActive: true } });
    if (!currency || !currency.isActive) throw errors.notFound('Currency', toCurrency);
    if (toCurrency === original.fromCurrency) {
      throw errors.precondition('Both sides are the same currency', 'errors.sameCurrencyPair');
    }

    const sameMoney = toCurrency === original.toCurrency;
    const was = { cash: original.payoutCashAmount, bank: original.payoutBankAmount };
    const channel: RateChannel = was.bank > 0n && was.cash === 0n ? 'BROKER' : 'CASH';
    // USDT into dollars is a coin for a dollar less a percentage, never the board's: as at the counter.
    const byPercent = isPercentPair(original.fromCurrency, toCurrency);
    // The price is checked against the deal's own, one for one into dollars, or the board's for another money.
    const board = sameMoney || byPercent ? null : await quoteExchange(original.fromCurrency, toCurrency, coins, channel, tx).catch(() => null);
    // Another money with no price on the board: nothing to check a slip against, so not done here.
    if (!sameMoney && !byPercent && !board) throw errors.precondition('No board price for that money', 'errors.correctNoBoard');
    const against = sameMoney ? original.rate : byPercent ? MONEY_FACTOR : (board?.rate ?? null);
    const tooFar = (price: bigint) =>
      errors.precondition('That price is too far from the deal’s', 'errors.correctPriceFar', {
        price: toDecimalString(price, 4),
        against: against ? toDecimalString(against, 4) : '—',
      });
    if (!priceIsSane(input.rate, against)) throw tooFar(input.rate);

    // The payout as typed, or the coins at the price; the price it comes to is what the deal records.
    const paid = input.toAmount !== undefined ? roundToDecimals(input.toAmount, currency.decimals) : payoutFor(coins, input.rate, currency.decimals);
    if (paid <= 0n) throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
    const applied = rateOf(coins, paid);
    if (!priceIsSane(applied, against)) throw tooFar(applied);
    // Into dollars a coin is worth a dollar at most: more would be the office paying to take it.
    if (isPercentPair(original.fromCurrency, toCurrency) && applied > MONEY_FACTOR) throw tooFar(applied);
    const percent = input.percent?.trim().replace(/%/g, '');
    const percentNote = percent && Number(percent) !== 0 && Number.isFinite(Number(percent)) ? `النسبة: ${percent}%` : null;
    if (sameMoney && coins === original.fromAmount && paid === original.toAmount) {
      throw errors.precondition('Nothing to correct', 'errors.correctNothing');
    }
    const profit = sameMoney
      ? profitAtSameMid({ fromAmount: original.fromAmount, toAmount: original.toAmount, profit: original.profitAmount }, coins, paid)
      : byPercent
        ? coins - paid
        : board
          ? board.toAmount + board.profit - paid
          : 0n;

    const before = `${toDecimalString(original.fromAmount, 2)} ${original.fromCurrency} ← ${toDecimalString(original.toAmount, 2)} ${original.toCurrency}`;
    const after = `${toDecimalString(coins, 2)} ${original.fromCurrency} ← ${toDecimalString(paid, 2)} ${toCurrency}`;
    const reason = `تصحيح المبلغ: ${before} إلى ${after}`;
    const reversed = await reverse(id, reason, actor, tx, { quiet: true, unconfirmed: true });

    const payout = dividePayout(paid, was, currency.decimals);
    const posted = await record(
      {
        type: original.type as TransactionType,
        branchId: original.branchId,
        fromCurrency: original.fromCurrency,
        fromAmount: coins,
        toCurrency,
        toAmount: paid,
        intake: { cash: original.intakeCashAmount, broker: original.intakeBrokerAmount },
        intakeChannel: original.intakeBankChannel,
        payout,
        payoutChannel: original.payoutBankChannel,
        payoutAccount: original.payoutAccount,
        rate: applied,
        rateId: sameMoney && applied === original.rate ? original.rateId : null,
        profitAmount: profit,
        customerId: original.customerId,
        counterpartyName: original.counterpartyName,
        counterpartyPhone: original.counterpartyPhone,
        mergedParts: original.mergedParts,
        notes: [original.notes, percentNote, `مصحّحة من ${original.reference}`].filter(Boolean).join(' — '),
      },
      actor,
      tx,
      { createdBy: original.createdById, quiet: true },
    );

    // The old deal names the new: a receipt or a 👍 that comes for the old one reaches this one.
    await tx.transaction.update({ where: { id }, data: { correctedToId: posted.id } });

    // What arrived on the chain, and the request it settled, follow the deal.
    await tx.chainTransaction.updateMany({ where: { linkedTransactionId: id }, data: { linkedTransactionId: posted.id } });
    await tx.chainTransaction.updateMany({ where: { mergedTransactionId: id }, data: { mergedTransactionId: posted.id } });
    await tx.chainTransaction.updateMany({ where: { splitTransactionId: id }, data: { splitTransactionId: posted.id } });
    await tx.usdtDepositRequest.updateMany({ where: { transactionId: id }, data: { transactionId: posted.id } });

    await audit.record(
      {
        action: 'UPDATE',
        module: 'exchange',
        entityType: 'Transaction',
        entityId: posted.id,
        summaryEn: `Corrected ${original.reference} as ${posted.reference}: ${before} to ${after}`,
        summaryAr: `تصحيح العملية ${original.reference} بالرقم ${posted.reference}: ${before} إلى ${after}`,
        actor,
        before: { reference: original.reference, fromAmount: original.fromAmount.toString(), toAmount: original.toAmount.toString(), toCurrency: original.toCurrency, rate: original.rate.toString() },
        after: { reference: posted.reference, fromAmount: coins.toString(), toAmount: paid.toString(), toCurrency, rate: applied.toString(), percent: percent || null },
      },
      tx,
    );

    return { posted, reversalId: reversed.reversalId, type: original.type, from: original.reference };
  }, db);

  // Told now that both are written: as a reversal and a recording by hand are.
  emitAsync('transaction.reversed', { transactionId: id, reversalId: done.reversalId, actorId: actor.id });
  emitAsync('transaction.posted', {
    transactionId: done.posted.id,
    reference: done.posted.reference,
    type: done.type as TransactionType,
    actorId: actor.id,
  });
  log.info('Deal corrected', { from: done.from, to: done.posted.reference });
  return done.posted;
}
