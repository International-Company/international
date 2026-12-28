import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma, withTransaction, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { toDecimalString } from '@/core/money/money';
import { createLogger } from '@/core/logger/logger';
import { emitAsync } from '@/core/events/bus';
import { containsInsensitive, wordsIn } from '@/core/db/search';
import { nextReference } from '@/modules/sequence/reference';
import * as audit from '@/modules/audit/audit.service';
import * as drawers from '@/modules/drawers/drawer.service';
import { requireOpenDay } from './business-day.service';
import { cashOwnerFor } from '@/modules/treasury/shift.service';
import {
  CATEGORIES,
  MACHINE_TYPES,
  TRANSACTION_TYPE_META,
  balancesFor,
  isRemittanceType,
  isSentRemittance,
  isWalletType,
  type BalanceSide,
  type Category,
  type TransactionStatus,
  type TransactionType,
} from './transaction-types';

/**
 * Recording what happened at the window.
 *
 * Both tools produce the same movement: one currency in, another out. So this
 * is one function rather than a posting rule per type — the machine and the USDT
 * counter differ in how they arrive at the two amounts, never in what happens to
 * the drawers afterwards.
 *
 * Recording is posting. The only correction is a reversal, which records the
 * opposite movement and leaves both rows standing: a receipt in a customer's
 * hand cannot be un-printed, so the books should not pretend otherwise.
 */

const log = createLogger('exchange:transaction');

export interface Actor {
  id: string;
  name: string;
  ip?: string | null;
  userAgent?: string | null;
  sessionId?: string;
  permissions: string[];
  branchId?: string | null;
}

export interface RecordInput {
  type: TransactionType;
  branchId: string;
  /** What the customer hands over. */
  fromCurrency: string;
  fromAmount: bigint;
  /** What the customer takes away. */
  toCurrency: string;
  toAmount: bigint;
  /**
   * How the customer paid. Omit for all cash, which is most of them.
   *
   * The two must sum to exactly `fromAmount`; a split allowed to disagree with
   * its own total leaks a fraction on every trade.
   */
  intake?: { cash: bigint; broker: bigint };
  /** Which of the broker's accounts the customer paid into. */
  intakeChannel?: string | null;
  /** How it is handed over. The mirror of `intake`, summing to `toAmount`. */
  payout?: { cash: bigint; bank: bigint };
  /** Where the transfer went. Recorded as given; see the schema for why. */
  payoutChannel?: string | null;
  /** The account on that channel — a wallet number, a phone, an IBAN. */
  payoutAccount?: string | null;
  /** Where the USDT was sent, for a withdrawal, and from which wallet. */
  payoutAddress?: string | null;
  payoutWalletId?: string | null;
  rate: bigint;
  rateId?: string | null;
  profitAmount?: bigint;
  customerId?: string | null;
  counterpartyName?: string | null;
  counterpartyPhone?: string | null;
  /** A remittance whose correspondent's price is still to be written. */
  pricePending?: boolean;
  /** What reaches a remittance's beneficiary, for showing only. */
  deliveredAmount?: bigint | null;
  deliveredUnit?: string | null;
  /** Who collects an incoming remittance here. */
  recipientName?: string | null;
  recipientPhone?: string | null;
  recipientIdNumber?: string | null;
  /** Several USDT transfers settled as one deal, as the group reads them: "100 + 50". */
  mergedParts?: string | null;
  notes?: string | null;
}

export interface RecordOptions {
  /** Whose deal this is, and whose cash it moves, when not the person recording it. */
  createdBy?: string;
  /** Tells no one. For a deal being moved, not a new one: see `moveToTeller`. */
  quiet?: boolean;
  /** Keeps it from the group; the office's own alerts still hear of it. */
  unannounced?: boolean;
  /**
   * A remittance's commission taken in other money: an exchange of that money
   * for nothing, the whole of it kept. Only then may an exchange pay out nothing,
   * in the money it took.
   */
  commission?: boolean;
}

export interface RecordedTransaction {
  id: string;
  reference: string;
  status: TransactionStatus;
}

/**
 * Records a transaction and moves both drawers, together or not at all.
 *
 * The two amounts arrive already priced. Deliberately: the machine and the
 * counter each have their own reason for the figure — a live quote in one case,
 * a price agreed with a waiting customer in the other — and re-deriving it here
 * would quietly overrule whichever of them was right.
 */
export async function record(
  input: RecordInput,
  actor: Actor,
  db: DbClient = prisma,
  options: RecordOptions = {},
): Promise<RecordedTransaction> {
  const commission = Boolean(options.commission) && input.type === 'EXCHANGE';
  if (input.fromAmount <= 0n || input.toAmount < 0n || (input.toAmount === 0n && !commission)) {
    throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  }
  /*
   * An exchange with the same currency on both sides is a mistake. A remittance
   * with different currencies would be one: the customer hands over shekels and
   * the correspondent is owed shekels, and the gap between the two figures is
   * the margin rather than a conversion.
   */
  // A wallet cash-out or top-up is one currency through two balances, the
  // fee being the gap — the same shape as a remittance, for the same reason.
  const isRemittance = isRemittanceType(input.type) || isWalletType(input.type);
  if (!isRemittance && !commission && input.fromCurrency === input.toCurrency) {
    throw errors.precondition('Both sides are the same currency', 'errors.sameCurrencyPair');
  }
  /*
   * A received remittance is the exception: dollars credited, paid out in
   * shekels at the board — PayPal at the counter, any network from a notice
   * taken on WhatsApp. The credit goes to its balance in its own currency and
   * the payout leaves in its own, so the books balance either way; the remittance
   * service decides which paths may convert. Sending stays one currency.
   */
  if (
    isRemittance &&
    input.type !== 'PAYPAL_IN' &&
    input.type !== 'REMITTANCE_IN' &&
    input.fromCurrency !== input.toCurrency
  ) {
    throw errors.precondition(
      'A remittance settles in one currency on both sides',
      'errors.remittanceCurrencyMismatch',
    );
  }

  const meta = TRANSACTION_TYPE_META[input.type];
  if (!meta) throw errors.precondition(`Unknown transaction type: ${input.type}`);

  /*
   * Which balances this type moves between, and how each side is divided when
   * it goes through more than one.
   *
   * A side pinned to one balance records the whole amount against it, except
   * the correspondent: a report adding these legs is adding up cash and broker
   * movements, and counting a correspondent debit among them would overstate
   * both. So that side records zeroes, and the movement below is what says
   * where the money actually went.
   */
  const balances = balancesFor(input.type);
  const split = (side: BalanceSide, total: bigint, given: { cash: bigint; broker: bigint } | undefined) => {
    if (side === 'CORRESPONDENT' || side === 'PAYPAL' || side === 'GOLD' || side === 'ATM' || side === 'NONE') {
      return { cash: 0n, broker: 0n };
    }
    if (side === 'CASH') return { cash: total, broker: 0n };
    return given ?? { cash: total, broker: 0n };
  };

  const intake = split(balances.intake, input.fromAmount, input.intake);
  const payout = split(
    balances.payout,
    input.toAmount,
    input.payout && { cash: input.payout.cash, broker: input.payout.bank },
  );

  // Exactly, not approximately. Checked here rather than at the caller because
  // this is the last place before the money moves, and every caller would
  // otherwise have to be trusted to have got it right.
  for (const [side, legs, total, key] of [
    [balances.intake, intake, input.fromAmount, 'errors.intakeDoesNotBalance'],
    [balances.payout, payout, input.toAmount, 'errors.payoutDoesNotBalance'],
  ] as const) {
    if (legs.cash < 0n || legs.broker < 0n) {
      throw errors.precondition('A leg cannot be negative', 'errors.amountNotPositive');
    }
    if (side === null && legs.cash + legs.broker !== total) {
      throw errors.precondition('The two legs must add up to their own total', key);
    }
  }

  /*
   * Money that goes through a bank belongs to a person who can be reached.
   *
   * A transfer leaves a trail with somebody else's name on it — the broker's —
   * and the office is the only party that knows whose money it was. Cash across
   * a counter is anonymous by its nature and always has been; a transfer is
   * not, and an office that cannot say who a transfer was for has a problem it
   * will only discover when somebody asks.
   *
   * So a leg through the broker, on either side, requires a name *and* a
   * number: a registered customer carrying a phone, or a name and phone typed
   * at the counter. Checked here rather than on each screen because there are
   * four ways to reach a broker leg — the machine, a split, the USDT counter
   * and a USDT sale — and a rule enforced in four places is a rule with three
   * places left to forget it.
   */
  /*
   * Money the office sends out through a bank belongs to someone who can be
   * named and reached. Money that only came in by transfer, handed back in
   * cash at the counter, is the counter's cash trade: the name and number are
   * taken when given, not demanded. Remittances and wallets keep the rule both ways.
   */
  const throughBroker = payout.broker > 0n || (intake.broker > 0n && isRemittance);

  const recorded = await withTransaction(async (tx) => {
    let customerPhone: string | null = null;

    if (input.customerId) {
      const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
      if (!customer) throw errors.notFound('Customer', input.customerId);
      if (customer.isBlocked) {
        throw errors.precondition(`Customer ${customer.code} is blocked`, 'errors.customerBlocked');
      }
      customerPhone = customer.phone;
    }

    if (throughBroker) {
      // A remittance received is paid to who collects it, not to who sent it.
      const named =
        input.customerId ?? (input.counterpartyName?.trim() || input.recipientName?.trim());
      const reachable =
        customerPhone?.trim() || input.counterpartyPhone?.trim() || input.recipientPhone?.trim();

      // A customer paying for a remittance by transfer can go without a name:
      // the proof and the number say whose it was. Their number still has to be there.
      if (!named && !isSentRemittance(input.type)) {
        throw errors.precondition(
          'A transfer needs the name of the person it is for',
          'errors.transferNeedsCustomer',
        );
      }
      if (!reachable) {
        throw errors.precondition(
          'A transfer needs a telephone number for the person it is for',
          'errors.transferNeedsPhone',
        );
      }
    }

    // Every transaction belongs to a day the manager opened, so a day can be
    // reviewed as a unit afterwards.
    const day = await requireOpenDay(input.branchId, new Date(), tx, actor);

    const reference = await nextReference('TXN', tx);

    const row = await tx.transaction.create({
      data: {
        reference,
        type: input.type,
        /*
         * A promise the branch made is pending until someone says it was kept;
         * a purely cash payout is finished the moment the notes cross the
         * counter. The branch makes two kinds of promise — a transfer through
         * the broker, and USDT sent from its own wallet — and both wait.
         *
         * Money coming *in* through the broker is not a promise the branch
         * made, so it does not make the trade pending. The teller who recorded
         * it is the person who checked it arrived.
         */
        status:
          payout.broker > 0n || input.type === 'USDT_SEND' ? 'PENDING_TRANSFER' : 'POSTED',
        branchId: input.branchId,
        customerId: input.customerId ?? null,
        fromCurrency: input.fromCurrency,
        fromAmount: input.fromAmount,
        toCurrency: input.toCurrency,
        toAmount: input.toAmount,
        intakeCashAmount: intake.cash,
        intakeBrokerAmount: intake.broker,
        intakeBankChannel: intake.broker > 0n ? (input.intakeChannel ?? null) : null,
        payoutCashAmount: payout.cash,
        payoutBankAmount: payout.broker,
        payoutBankChannel: payout.broker > 0n ? (input.payoutChannel ?? null) : null,
        payoutAccount: payout.broker > 0n ? input.payoutAccount?.trim() || null : null,
        payoutAddress: input.payoutAddress ?? null,
        payoutWalletId: input.payoutWalletId ?? null,
        rate: input.rate,
        rateId: input.rateId ?? null,
        profitAmount: input.profitAmount ?? 0n,
        pricePending: input.pricePending ?? false,
        unannounced: options.unannounced ?? false,
        deliveredAmount: input.deliveredAmount ?? null,
        deliveredUnit: input.deliveredUnit ?? null,
        recipientName: input.recipientName?.trim() || null,
        recipientPhone: input.recipientPhone?.trim() || null,
        recipientIdNumber: input.recipientIdNumber?.trim() || null,
        mergedParts: input.mergedParts ?? null,
        counterpartyName: input.counterpartyName ?? null,
        counterpartyPhone: input.counterpartyPhone ?? null,
        notes: input.notes ?? null,
        businessDayId: day.id,
        createdById: options.createdBy ?? actor.id,
      },
    });

    /*
     * In and out in the same database transaction as the row itself. If either
     * balance cannot cover its leg this throws and nothing above survives.
     *
     * The bank leg is taken now, not when the transfer is confirmed. Deferring
     * it would let two pending transfers each promise money the account does
     * not hold — which is the entire guarantee the bank balance exists to give.
     * Confirmation therefore moves nothing; it only records that the promise
     * was kept.
     */
    /*
     * The two sides, named rather than assumed, and built the same way.
     *
     * A side pinned to one balance is one movement. A side that can go through
     * the till and the broker at once is two, and the account is carried on the
     * broker movement so his statement can be checked line by line.
     */
    /*
     * Whose cash this is. A teller on shift trades out of the drawer they
     * counted this morning and will hand back tonight; anyone else out of the
     * treasury. Resolved once, here, so both sides of the transaction agree.
     */
    const cashOwner = await cashOwnerFor(options.createdBy ?? actor.id, tx);

    const sideLegs = (
      side: BalanceSide,
      currency: string,
      direction: 'IN' | 'OUT',
      total: bigint,
      legs: { cash: bigint; broker: bigint },
      account: string | null | undefined,
    ): drawers.Movement[] => {
      const common = {
        currency,
        direction,
        reason: 'TRANSACTION' as const,
        transactionId: row.id,
        businessDayId: day.id,
      };
      // A side that moves nothing — a sale only recorded — has no legs.
      if (side === 'NONE') return [];
      // The correspondent is the office's account, never a teller's.
      if (side) return [{ ...common, kind: side, amount: total, owner: side === 'CASH' ? cashOwner : undefined }];

      return [
        ...(legs.cash > 0n
          ? [{ ...common, kind: 'CASH' as const, amount: legs.cash, owner: cashOwner }]
          : []),
        // The broker's balance belongs to the office; a teller instructing a
        // transfer draws on the company's claim, not on their own drawer.
        ...(legs.broker > 0n
          ? [{ ...common, kind: 'BROKER' as const, amount: legs.broker, account: account ?? null }]
          : []),
      ];
    };

    await drawers.move(
      [
        ...sideLegs(
          balances.intake,
          input.fromCurrency,
          'IN',
          input.fromAmount,
          intake,
          input.intakeChannel,
        ),
        ...sideLegs(
          balances.payout,
          input.toCurrency,
          'OUT',
          input.toAmount,
          payout,
          input.payoutChannel,
        ),
      ],
      actor,
      tx,
    );

    await audit.record(
      {
        action: 'POST',
        module: 'exchange',
        entityType: 'Transaction',
        entityId: row.id,
        /*
         * A transfer is spelled out rather than folded into a total. Somebody
         * reading this line back — a manager, an auditor, the office itself a
         * year later — needs to see that part of it left through a bank, how
         * much, to which account, and for whom, without opening anything else.
         * A split that reads only as one figure hides exactly the half that is
         * worth asking about.
         */
        summaryEn: `${meta.nameEn} ${reference}: ${toDecimalString(input.fromAmount, 2)} ${input.fromCurrency} for ${toDecimalString(input.toAmount, 2)} ${input.toCurrency}${describeBroker(payout, intake, input, 'en')}`,
        summaryAr: `${meta.nameAr} ${reference}: ${toDecimalString(input.fromAmount, 2)} ${input.fromCurrency} مقابل ${toDecimalString(input.toAmount, 2)} ${input.toCurrency}${describeBroker(payout, intake, input, 'ar')}`,
        actor,
        after: {
          reference,
          type: input.type,
          fromAmount: input.fromAmount.toString(),
          fromCurrency: input.fromCurrency,
          toAmount: input.toAmount.toString(),
          toCurrency: input.toCurrency,
          rate: input.rate.toString(),
          // The bank half, named on its own so a search can find it.
          ...(payout.broker > 0n
            ? {
                payoutBankAmount: payout.broker.toString(),
                payoutCashAmount: payout.cash.toString(),
                payoutBankChannel: input.payoutChannel ?? null,
              }
            : {}),
          ...(intake.broker > 0n
            ? {
                intakeBrokerAmount: intake.broker.toString(),
                intakeCashAmount: intake.cash.toString(),
                intakeBankChannel: input.intakeChannel ?? null,
              }
            : {}),
          ...(payout.broker > 0n || intake.broker > 0n
            ? {
                counterpartyName: input.counterpartyName ?? null,
                counterpartyPhone: input.counterpartyPhone ?? null,
                customerId: input.customerId ?? null,
              }
            : {}),
        },
      },
      tx,
    );

    // The row's own status, not a repeated literal. A payout with a bank leg
    // is pending, and a caller told otherwise would show the teller a finished
    // transaction that the manager still has to confirm.
    return { id: row.id, reference, status: row.status as TransactionStatus };
  }, db);

  if (!options.quiet) {
    emitAsync('transaction.posted', {
      transactionId: recorded.id,
      reference: recorded.reference,
      type: input.type,
      actorId: actor.id,
      unannounced: options.unannounced,
    });
  }

  log.info('Transaction recorded', { reference: recorded.reference, type: input.type });

  return recorded;
}

/**
 * Undoes a posted transaction by recording its mirror image.
 *
 * Checked here and not only at the route. A teller records and posts their own
 * work, so undoing it is the manager's control over it — the one place the two
 * roles differ on a transaction, and too important to rest on a single caller
 * remembering to guard it.
 */
/**
 * Whose drawer a reversed deal's cash comes back through.
 *
 * Only the shift it was recorded on still holds that cash. A deal from an
 * earlier shift — yesterday's, reversed today — was handed over when that
 * shift closed, so it comes back through the treasury, not the new shift's
 * drawer, which never held it.
 */
export async function reversalCashOwner(tellerId: string | null, recordedAt: Date, db: DbClient = prisma) {
  if (!tellerId) return drawers.TREASURY;
  const sameShift = await db.shift.findFirst({
    where: { tellerId, status: 'OPEN', openedAt: { lte: recordedAt } },
    select: { id: true },
  });
  return sameShift ? drawers.tellerOwner(tellerId) : drawers.TREASURY;
}

export async function reverse(
  id: string,
  reason: string,
  actor: Actor,
  db: DbClient = prisma,
  options: {
    quiet?: boolean;
    /** Only while its transfer is still unconfirmed: a correction must never undo money already sent. */
    unconfirmed?: boolean;
    /** Undoing the exchange that paid part of a remittance, as part of undoing the remittance. */
    withPair?: boolean;
  } = {},
): Promise<{ reversalId: string; reference: string }> {
  if (!reason.trim()) {
    throw errors.validation([{ path: 'reason', message: 'A reason is required to reverse' }]);
  }
  /*
   * The manager reverses anything. A teller may only delete his own exchange,
   * recorded in the day still open, before any transfer in it was sent — the
   * wrong entry caught at the counter. Once money has left the bank, or the day
   * has been closed and counted, it is the manager's call again.
   */
  const anyone = actor.permissions.includes('exchange.transaction.reverse');
  if (!anyone && !actor.permissions.includes('exchange.transaction.reverseOwn')) {
    throw errors.forbidden('exchange.transaction.reverse');
  }

  const result = await withTransaction(async (tx) => {
    const original = await tx.transaction.findUnique({ where: { id } });
    if (!original) throw errors.notFound('Transaction', id);

    if (!anyone) {
      // Anything he recorded on the machine — an exchange, or a wallet
      // cash-out or top-up beside it.
      if (
        !(MACHINE_TYPES as readonly string[]).includes(original.type) ||
        original.createdById !== actor.id
      ) {
        throw errors.forbidden('exchange.transaction.reverse');
      }
      if (original.transferConfirmedAt) {
        throw errors.conflict(
          'The transfer in this exchange has already been sent',
          'errors.ownReverseSent',
        );
      }
    }

    // A transfer still awaiting confirmation is exactly the case where undoing
    // is most useful — the mistake is caught before the money leaves the bank —
    // so it is reversible too. Only an already-reversed one is not.
    if (original.status !== 'POSTED' && original.status !== 'PENDING_TRANSFER') {
      throw errors.conflict('Only a posted transaction can be reversed', 'errors.notPosted');
    }
    if (original.reversalOfId) {
      throw errors.conflict('A reversal cannot itself be reversed', 'errors.cannotReverseReversal');
    }

    const existing = await tx.transaction.findFirst({ where: { reversalOfId: id } });
    if (existing) {
      throw errors.conflict('This transaction has already been reversed', 'errors.alreadyReversed');
    }

    /*
     * A remittance paid partly in other money, and the exchange that turned that
     * money into the remittance's, are undone together. The exchange goes first,
     * putting back the money the remittance then gives up, in the same database
     * transaction: both or neither. Alone, the exchange is not undone.
     */
    if (original.pairedId && original.type === 'EXCHANGE' && !options.withPair) {
      throw errors.conflict('This exchange paid part of a remittance: undo the remittance', 'errors.pairedExchange');
    }
    if (original.pairedId && original.type !== 'EXCHANGE') {
      const pairUndone = await tx.transaction.findFirst({ where: { reversalOfId: original.pairedId }, select: { id: true } });
      if (!pairUndone) {
        await reverse(original.pairedId, reason, actor, tx, { quiet: true, unconfirmed: options.unconfirmed, withPair: true });
      }
    }

    const day = await requireOpenDay(original.branchId, new Date(), tx, actor);
    if (!anyone && original.businessDayId !== day.id) {
      throw errors.conflict(
        'Only an exchange from the open day can be deleted',
        'errors.ownReverseOldDay',
      );
    }
    const reference = await nextReference('TXN', tx);

    /*
     * The balances the original moved between, read from its type.
     *
     * The reversal has to return the money to where it actually came from. For
     * an exchange that is the payout legs on the row; for a remittance it is
     * the correspondent, which no column records — so it is derived from the
     * same function that decided it when the original was posted.
     */
    const mirrored = balancesFor(original.type as TransactionType);

    /*
     * How each side of the original was divided.
     *
     * A row recorded before a side could be split carries zeroes in both its
     * legs. Those were all cash — that was the only thing either side could be
     * — so they are read that way rather than restoring nothing at all. The
     * migration backfills them too; this is the belt to that pair of braces,
     * and it also covers anything written by a path that forgot to set them. It
     * cannot mistake a pinned side for one of those: those are read from the
     * type instead, and never reach this.
     */
    const divided = (cash: bigint, broker: bigint, total: bigint) =>
      cash + broker === total ? { cash, broker } : { cash: total, broker: 0n };

    // Taken into the withdrawal machine's account: neither notes nor the broker, so no leg on the row.
    const wasIntake =
      mirrored.intake === 'ATM'
        ? { cash: 0n, broker: 0n }
        : divided(original.intakeCashAmount, original.intakeBrokerAmount, original.fromAmount);
    const wasPayout =
      mirrored.payout === 'NONE' || mirrored.payout === 'GOLD'
        ? { cash: 0n, broker: 0n }
        : divided(original.payoutCashAmount, original.payoutBankAmount, original.toAmount);

    // The mirror: what went out comes back, what came in goes away.
    const reversal = await tx.transaction.create({
      data: {
        reference,
        type: original.type,
        status: 'POSTED',
        branchId: original.branchId,
        customerId: original.customerId,
        fromCurrency: original.toCurrency,
        fromAmount: original.toAmount,
        toCurrency: original.fromCurrency,
        toAmount: original.fromAmount,
        /*
         * The original's two sides, swapped. What the branch paid out it now
         * takes back in, and what it took in it now pays out — through the same
         * balances and the same broker accounts, or the two sides would never
         * cancel on his statement. Left at the default zero these would
         * disagree with the movements made below, and any report adding up legs
         * would quietly miss every reversal.
         */
        intakeCashAmount: wasPayout.cash,
        intakeBrokerAmount: wasPayout.broker,
        intakeBankChannel: original.payoutBankChannel,
        payoutCashAmount: wasIntake.cash,
        payoutBankAmount: wasIntake.broker,
        payoutBankChannel: original.intakeBankChannel,
        rate: original.rate,
        profitAmount: -original.profitAmount,
        counterpartyName: original.counterpartyName,
        counterpartyPhone: original.counterpartyPhone,
        notes: `Reversal of ${original.reference}: ${reason}`,
        reversalOfId: original.id,
        reverseReason: reason,
        businessDayId: day.id,
        createdById: actor.id,
      },
    });

    /*
     * Whose cash it was. A deal on a teller's shift moved their drawer, so
     * undoing it has to move that drawer back; left to the default it moved the
     * treasury instead, and both were wrong by the size of the deal. Once that
     * shift has closed the teller has handed their cash over, so it comes back
     * to the treasury, which is where it now is.
     */
    const movedCash = await tx.drawerMovement.findFirst({
      where: { transactionId: id, drawer: { kind: 'CASH' } },
      select: { drawer: { select: { ownerKey: true } } },
    });
    const tellerId = movedCash ? drawers.ownerTellerId(movedCash.drawer.ownerKey) : null;
    const cashOwner = await reversalCashOwner(tellerId, original.createdAt, tx);

    /*
     * Every leg goes back to the balance it came from.
     *
     * Returning a split wholly to cash would quietly move money between the
     * broker's account and the till — the totals would still balance, and both
     * balances would be wrong.
     */
    const undo = (
      side: BalanceSide,
      currency: string,
      direction: 'IN' | 'OUT',
      total: bigint,
      legs: { cash: bigint; broker: bigint },
      account: string | null,
    ): drawers.Movement[] => {
      const common = {
        currency,
        direction,
        reason: 'REVERSAL' as const,
        transactionId: reversal.id,
        businessDayId: day.id,
      };
      if (side === 'NONE') return [];
      if (side) {
        return [
          {
            ...common,
            kind: side,
            amount: total,
            owner: side === 'CASH' ? cashOwner : undefined,
          },
        ];
      }

      return [
        ...(legs.cash > 0n
          ? [{ ...common, kind: 'CASH' as const, amount: legs.cash, owner: cashOwner }]
          : []),
        ...(legs.broker > 0n
          ? [{ ...common, kind: 'BROKER' as const, amount: legs.broker, account }]
          : []),
      ];
    };

    await drawers.move(
      [
        ...undo(
          mirrored.payout,
          original.toCurrency,
          'IN',
          original.toAmount,
          wasPayout,
          original.payoutBankChannel,
        ),
        ...undo(
          mirrored.intake,
          original.fromCurrency,
          'OUT',
          original.fromAmount,
          wasIntake,
          original.intakeBankChannel,
        ),
      ],
      actor,
      tx,
    );

    /*
     * Marked reversed only as it was read: a confirmation of its transfer that
     * committed meanwhile changes its status, and then the whole reversal —
     * every leg above — rolls back rather than undoing money already sent.
     */
    const marked = await tx.transaction.updateMany({
      where: {
        id,
        status: original.status,
        transferConfirmedAt: options.unconfirmed ? null : original.transferConfirmedAt,
      },
      data: { status: 'REVERSED' },
    });
    if (marked.count === 0) {
      throw errors.conflict('This transaction changed while it was being reversed', 'errors.notPosted');
    }

    await audit.record(
      {
        action: 'REVERSE',
        module: 'exchange',
        entityType: 'Transaction',
        entityId: id,
        summaryEn: `Reversed ${original.reference} with ${reference}: ${reason}`,
        summaryAr: `عكس العملية ${original.reference} بالعملية ${reference}: ${reason}`,
        actor,
        after: { reversal: reference, reason },
      },
      tx,
    );

    return { reversalId: reversal.id, reference, originalReference: original.reference };
  }, db);

  if (!options.quiet) {
    emitAsync('transaction.reversed', {
      transactionId: id,
      reversalId: result.reversalId,
      actorId: actor.id,
    });
  }

  log.warn('Transaction reversed', { original: result.originalReference, reversal: result.reference });

  return { reversalId: result.reversalId, reference: result.reference };
}

// ---------------------------------------------------------------------------
// Moving a deal to the teller it belonged to
// ---------------------------------------------------------------------------

const MACHINE_PERMISSION = 'exchange.machine.use';

/** The people a deal can be moved to: active, and able to work the machine. */
export async function movableTellers(db: DbClient = prisma) {
  return db.user.findMany({
    where: {
      status: 'ACTIVE',
      roles: { some: { role: { permissions: { some: { permission: { key: MACHINE_PERMISSION } } } } } },
    },
    orderBy: { fullNameAr: 'asc' },
    select: { id: true, fullNameAr: true, fullNameEn: true },
  });
}

/** What a teller can be handed: the machine's deals, and USDT taken in at the counter. */
export const MOVABLE_TYPES = [...MACHINE_TYPES, 'USDT_RECEIVE'] as const;

export type MoveRefusal =
  | 'errors.moveNotMachineDeal'
  | 'errors.notPosted'
  | 'errors.cannotReverseReversal'
  | 'errors.ownReverseSent'
  | 'errors.moveSameTeller'
  | 'errors.moveOldDay';

/**
 * Why a deal cannot be moved, or null when it can. A deal whose transfer has
 * left the bank is refused because undoing it would record the money as still
 * owed; one from an earlier day because it would land in today and leave the
 * day it belongs to unchanged.
 */
export function moveRefusal(
  deal: {
    type: string;
    status: string;
    reversalOfId: string | null;
    transferConfirmedAt: Date | null;
    createdById: string;
    businessDayId: string | null;
  },
  tellerId: string,
  openDayId: string,
): MoveRefusal | null {
  if (!(MOVABLE_TYPES as readonly string[]).includes(deal.type)) return 'errors.moveNotMachineDeal';
  if (deal.reversalOfId) return 'errors.cannotReverseReversal';
  if (deal.status !== 'POSTED' && deal.status !== 'PENDING_TRANSFER') return 'errors.notPosted';
  if (deal.transferConfirmedAt) return 'errors.ownReverseSent';
  if (deal.createdById === tellerId) return 'errors.moveSameTeller';
  if (deal.businessDayId !== openDayId) return 'errors.moveOldDay';
  return null;
}

/**
 * Hands a deal recorded on the wrong account to the teller it belonged to.
 *
 * The cash is why this is not a change of name: a deal moved the drawer of
 * whoever recorded it, so the books only agree if that drawer is put back and
 * the teller's is moved instead. So it is the two things the system already
 * trusts — a reversal and a recording — done as one, at the same figures and
 * the same price, not the board's price now.
 *
 * Quiet, unlike either of those alone. Nothing happened at the counter: the
 * customer has their money and any transfer is still owed once, so telling the
 * WhatsApp group of a deletion and a new deal would only invite someone to send
 * it twice. The audit says what happened, and who did it.
 */
export async function moveToTeller(
  id: string,
  tellerId: string,
  actor: Actor,
  db: DbClient = prisma,
): Promise<RecordedTransaction> {
  if (!actor.permissions.includes('exchange.transaction.reverse')) {
    throw errors.forbidden('exchange.transaction.reverse');
  }

  const moved = await withTransaction(async (tx) => {
    const original = await tx.transaction.findUnique({ where: { id } });
    if (!original) throw errors.notFound('Transaction', id);

    const teller = (await movableTellers(tx)).find((user) => user.id === tellerId);
    if (!teller) {
      throw errors.precondition('That person cannot work the machine', 'errors.moveNotTeller');
    }

    const day = await requireOpenDay(original.branchId, new Date(), tx, actor);
    const refusal = moveRefusal(original, tellerId, day.id);
    if (refusal) throw errors.precondition(`This deal cannot be moved: ${refusal}`, refusal);

    const reason = `نقل إلى ${teller.fullNameAr}`;
    await reverse(id, reason, actor, tx, { quiet: true });

    const posted = await record(
      {
        type: original.type as TransactionType,
        branchId: original.branchId,
        fromCurrency: original.fromCurrency,
        fromAmount: original.fromAmount,
        toCurrency: original.toCurrency,
        toAmount: original.toAmount,
        intake: { cash: original.intakeCashAmount, broker: original.intakeBrokerAmount },
        intakeChannel: original.intakeBankChannel,
        payout: { cash: original.payoutCashAmount, bank: original.payoutBankAmount },
        payoutChannel: original.payoutBankChannel,
        payoutAccount: original.payoutAccount,
        rate: original.rate,
        rateId: original.rateId,
        profitAmount: original.profitAmount,
        customerId: original.customerId,
        counterpartyName: original.counterpartyName,
        counterpartyPhone: original.counterpartyPhone,
        mergedParts: original.mergedParts,
        notes: original.notes,
      },
      actor,
      tx,
      { createdBy: teller.id, quiet: true },
    );

    // USDT taken in is tied to the transfer that brought it and the request it
    // settled; they follow the deal, or the transfer would read as spoken for by
    // a deleted deal and the request as unsettled.
    await tx.chainTransaction.updateMany({
      where: { linkedTransactionId: id },
      data: { linkedTransactionId: posted.id },
    });
    await tx.chainTransaction.updateMany({
      where: { mergedTransactionId: id },
      data: { mergedTransactionId: posted.id },
    });
    await tx.chainTransaction.updateMany({
      where: { splitTransactionId: id },
      data: { splitTransactionId: posted.id },
    });
    await tx.usdtDepositRequest.updateMany({
      where: { transactionId: id },
      data: { transactionId: posted.id },
    });

    await audit.record(
      {
        action: 'UPDATE',
        module: 'exchange',
        entityType: 'Transaction',
        entityId: posted.id,
        summaryEn: `Moved ${original.reference} to ${teller.fullNameEn} as ${posted.reference}`,
        summaryAr: `نقل العملية ${original.reference} إلى ${teller.fullNameAr} بالرقم ${posted.reference}`,
        actor,
        before: { reference: original.reference, createdById: original.createdById },
        after: { reference: posted.reference, createdById: teller.id },
      },
      tx,
    );

    return { posted, from: original.reference };
  }, db);

  log.info('Deal moved to a teller', { from: moved.from, to: moved.posted.reference });
  return moved.posted;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface TransactionFilter {
  status?: TransactionStatus;
  type?: TransactionType;
  /** صرافة، حوالات، USDT — narrower than all, wider than one type. */
  category?: Category;
  createdById?: string;
  from?: Date;
  to?: Date;
  search?: string;
  page?: number;
  pageSize?: number;
}

function buildWhere(filter: TransactionFilter, actor: Actor): Prisma.TransactionWhereInput {
  const where: Prisma.TransactionWhereInput = {};

  // Without `viewAll`, a teller sees only their own work.
  if (!actor.permissions.includes('exchange.transaction.viewAll')) {
    where.createdById = actor.id;
  } else if (filter.createdById) {
    where.createdById = filter.createdById;
  }

  if (filter.status) where.status = filter.status;
  if (filter.type) where.type = filter.type;
  else if (filter.category) where.type = { in: [...CATEGORIES[filter.category]] };

  if (filter.from || filter.to) {
    where.createdAt = {
      ...(filter.from ? { gte: filter.from } : {}),
      ...(filter.to ? { lte: filter.to } : {}),
    };
  }

  if (filter.search) {
    // Every word typed, in any of its spellings — «احمد زياده» finds «أحمد زيادة» — in any of these.
    const typed = filter.search.trim();
    const digits = /^[\d\s+\-٠-٩]+$/.test(typed) ? typed.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, '') : '';
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
      wordsIn<Prisma.TransactionWhereInput>(digits || typed, [
        (match) => ({ reference: match }),
        (match) => ({ counterpartyName: match }),
        (match) => ({ counterpartyPhone: match }),
        // An incoming remittance carries only who collected it.
        (match) => ({ recipientName: match }),
        (match) => ({ recipientPhone: match }),
        (match) => ({ payoutAccount: match }),
        (match) => ({ customer: { fullNameEn: match } }),
        (match) => ({ customer: { fullNameAr: match } }),
        (match) => ({ customer: { code: match } }),
        (match) => ({ customer: { phone: match } }),
      ]),
    ];
  }

  return where;
}

/**
 * Editing the parts of a transaction that never moved money.
 *
 * The note, who the other party was, which customer it belongs to. None of
 * these produced a drawer movement, so changing them cannot make a balance
 * disagree with its history — and a name typed wrong at the window should be
 * fixable without reversing a correct trade.
 *
 * The amounts, the rate and the currencies are not here on purpose. Editing
 * those in place would leave the movements saying one thing and the transaction
 * another: `verifyBalances()` would still pass, because the movements would be
 * untouched, while the row lied about what it had done. A silent wrong answer
 * that survives every check is worse than a visible one. `correct` exists for
 * that, and moves the money to match.
 *
 * A reversal row is refused: its note carries the reason it was reversed, and
 * that is not a field to rewrite.
 */
export async function updateDetails(
  id: string,
  patch: {
    notes?: string | null;
    counterpartyName?: string | null;
    counterpartyPhone?: string | null;
    customerId?: string | null;
    /** A remittance's recipient, as the transfer goes to them. */
    recipientName?: string | null;
    /** Where a transfer goes: words on the deal, not a ledger account. */
    payoutAccount?: string | null;
    payoutBankChannel?: string | null;
  },
  actor: Actor,
  db: DbClient = prisma,
) {
  const anyone = actor.permissions.includes('exchange.transaction.edit');
  if (!anyone && !actor.permissions.includes('exchange.transaction.editOwn')) {
    throw errors.forbidden('exchange.transaction.edit');
  }

  const original = await db.transaction.findUnique({ where: { id } });
  if (!original) throw errors.notFound('Transaction', id);
  // A teller puts right only what they recorded themselves.
  if (!anyone && original.createdById !== actor.id) {
    throw errors.forbidden('exchange.transaction.edit');
  }
  // Which registered customer a deal belongs to is the manager's call.
  if (!anyone) patch = { ...patch, customerId: undefined };

  if (original.reversalOfId) {
    throw errors.conflict(
      'A reversal carries the reason it was made; it is not edited',
      'errors.cannotEditReversal',
    );
  }

  if (patch.customerId) {
    const customer = await db.customer.findUnique({ where: { id: patch.customerId } });
    if (!customer) throw errors.notFound('Customer', patch.customerId);
    if (customer.isBlocked) {
      throw errors.precondition(`Customer ${customer.code} is blocked`, 'errors.customerBlocked');
    }
  }

  const updated = await db.transaction.update({
    where: { id },
    data: {
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.counterpartyName !== undefined
        ? { counterpartyName: patch.counterpartyName }
        : {}),
      ...(patch.counterpartyPhone !== undefined
        ? { counterpartyPhone: patch.counterpartyPhone }
        : {}),
      ...(patch.customerId !== undefined ? { customerId: patch.customerId } : {}),
      ...(patch.recipientName !== undefined ? { recipientName: patch.recipientName } : {}),
      // Only on a deal that pays by transfer: one paid in notes has nowhere to send.
      ...(patch.payoutAccount !== undefined && original.payoutBankAmount > 0n
        ? { payoutAccount: patch.payoutAccount }
        : {}),
      ...(patch.payoutBankChannel !== undefined && original.payoutBankAmount > 0n
        ? { payoutBankChannel: patch.payoutBankChannel }
        : {}),
    },
  });

  await audit.record({
    action: 'UPDATE',
    module: 'exchange',
    entityType: 'Transaction',
    entityId: id,
    summaryEn: `Edited the details of ${original.reference}`,
    summaryAr: `تعديل بيانات العملية ${original.reference}`,
    actor,
    before: {
      notes: original.notes,
      counterpartyName: original.counterpartyName,
      counterpartyPhone: original.counterpartyPhone,
      customerId: original.customerId,
      recipientName: original.recipientName,
      payoutAccount: original.payoutAccount,
      payoutBankChannel: original.payoutBankChannel,
    },
    after: {
      notes: updated.notes,
      counterpartyName: updated.counterpartyName,
      counterpartyPhone: updated.counterpartyPhone,
      customerId: updated.customerId,
      recipientName: updated.recipientName,
      payoutAccount: updated.payoutAccount,
      payoutBankChannel: updated.payoutBankChannel,
    },
  });

  log.info('Transaction details edited', { reference: original.reference });

  // Any change marks the deal's messages; what the group was told is rewritten too.
  const said = [
    'counterpartyName',
    'counterpartyPhone',
    'customerId',
    'recipientName',
    'payoutAccount',
    'payoutBankChannel',
  ] as const;
  const told = said.some((field) => original[field] !== updated[field]);
  if (told || original.notes !== updated.notes) {
    emitAsync('transaction.edited', { transactionId: id, actorId: actor.id, told });
  }

  return { id: updated.id, reference: updated.reference };
}

/** The deals whose payment can be put right in place: a remittance sent. */
export const INTAKE_CHANGEABLE = ['REMITTANCE_OUT', 'PAYPAL_OUT'] as const;

/**
 * How the customer paid for a remittance, put right after it was recorded:
 * notes taken that were really a transfer into an office account, or the reverse.
 *
 * Unlike the rest of a deal's money this is changed in place, because nothing
 * about the deal itself changes — the same sum, the same price, the same
 * customer, the same message in the group. Only where the money landed was
 * written wrong. So the drawers are moved by the difference, against this same
 * deal, and its two legs are rewritten to match: the movements under it still
 * add up to what the row says, and a later reversal undoes what the row now says.
 *
 * `allowed` is the counter's list of accounts, read by the caller.
 */
export async function changeIntake(
  id: string,
  change: { broker: bigint; channel: string | null },
  allowed: string[],
  actor: Actor,
  db: DbClient = prisma,
): Promise<{ id: string; reference: string }> {
  const anyone = actor.permissions.includes('exchange.transaction.edit');
  if (!anyone && !actor.permissions.includes('exchange.transaction.editOwn')) {
    throw errors.forbidden('exchange.transaction.edit');
  }

  const result = await withTransaction(async (tx) => {
    const original = await tx.transaction.findUnique({ where: { id } });
    if (!original) throw errors.notFound('Transaction', id);
    if (!anyone && original.createdById !== actor.id) {
      throw errors.forbidden('exchange.transaction.edit');
    }
    if (!(INTAKE_CHANGEABLE as readonly string[]).includes(original.type)) {
      throw errors.precondition(
        'Only a remittance sent has its payment changed',
        'errors.intakeNotChangeable',
      );
    }
    if (original.pairedId) {
      throw errors.precondition('Paid partly in other money: undo it and send it again', 'errors.correctPaired');
    }
    if (original.reversalOfId) {
      throw errors.conflict('A reversal cannot itself be changed', 'errors.cannotEditReversal');
    }
    if (original.status !== 'POSTED' && original.status !== 'PENDING_TRANSFER') {
      throw errors.conflict('Only a posted transaction can be changed', 'errors.notPosted');
    }

    const total = original.fromAmount;
    const broker = change.broker;
    if (broker < 0n || broker > total) {
      throw errors.precondition('The transfer is more than was paid', 'errors.intakeDoesNotBalance');
    }
    const channel = broker > 0n ? change.channel?.trim() || '' : null;
    if (channel !== null) {
      if (!channel) {
        throw errors.precondition(
          'Say which account it came into',
          'errors.transferChannelRequired',
        );
      }
      if (!allowed.includes(channel)) {
        throw errors.precondition(
          `${channel} is not a destination the counter offers`,
          'errors.transferChannelUnknown',
          { channel },
        );
      }
      // A transfer belongs to someone who can be reached, as when it was recorded —
      // for remittances and wallets; a counter trade paid in by transfer goes without.
      const keepsContact = isRemittanceType(original.type) || isWalletType(original.type);
      const customerPhone = keepsContact && original.customerId
        ? (await tx.customer.findUnique({ where: { id: original.customerId } }))?.phone
        : null;
      if (keepsContact && !customerPhone?.trim() && !original.counterpartyPhone?.trim()) {
        throw errors.precondition(
          'A transfer needs a telephone number for the person it is for',
          'errors.transferNeedsPhone',
        );
      }
    }

    // What the row said, read the way a reversal reads it.
    const was =
      original.intakeCashAmount + original.intakeBrokerAmount === total
        ? { cash: original.intakeCashAmount, broker: original.intakeBrokerAmount }
        : { cash: total, broker: 0n };
    const now = { cash: total - broker, broker };
    if (
      was.cash === now.cash &&
      was.broker === now.broker &&
      (was.broker === 0n || original.intakeBankChannel === channel)
    ) {
      return { original, changed: false, wasCash: was.broker === 0n };
    }

    const day = await requireOpenDay(original.branchId, new Date(), tx, actor);
    if (!anyone && original.businessDayId !== day.id) {
      throw errors.conflict(
        'Only a deal from the open day can be changed',
        'errors.ownReverseOldDay',
      );
    }

    // Whose cash it was: the drawer it went into, or the treasury once that shift closed.
    const movedCash = await tx.drawerMovement.findFirst({
      where: { transactionId: id, drawer: { kind: 'CASH' } },
      select: { drawer: { select: { ownerKey: true } } },
    });
    const tellerId = movedCash ? drawers.ownerTellerId(movedCash.drawer.ownerKey) : null;
    // Only the shift it was recorded on: an earlier shift's cash is in the treasury now.
    const cashOwner = await reversalCashOwner(tellerId ?? original.createdById, original.createdAt, tx);

    const common = {
      currency: original.fromCurrency,
      reason: 'TRANSACTION' as const,
      transactionId: id,
      businessDayId: day.id,
    };
    const movements: drawers.Movement[] = [];
    // The cash by the difference; the transfer taken off the account it was on and put on the new one.
    if (now.cash !== was.cash) {
      movements.push({
        ...common,
        kind: 'CASH',
        owner: cashOwner,
        direction: now.cash > was.cash ? 'IN' : 'OUT',
        amount: now.cash > was.cash ? now.cash - was.cash : was.cash - now.cash,
      });
    }
    if (was.broker > 0n) {
      movements.push({
        ...common,
        kind: 'BROKER',
        account: original.intakeBankChannel,
        direction: 'OUT',
        amount: was.broker,
      });
    }
    if (now.broker > 0n) {
      movements.push({ ...common, kind: 'BROKER', account: channel, direction: 'IN', amount: now.broker });
    }
    await drawers.move(movements, actor, tx);

    await tx.transaction.update({
      where: { id },
      data: {
        intakeCashAmount: now.cash,
        intakeBrokerAmount: now.broker,
        intakeBankChannel: now.broker > 0n ? channel : null,
      },
    });

    await audit.record(
      {
        action: 'UPDATE',
        module: 'exchange',
        entityType: 'Transaction',
        entityId: id,
        summaryEn: `Changed how ${original.reference} was paid`,
        summaryAr: `تعديل طريقة استلام العملية ${original.reference}`,
        actor,
        before: {
          intakeCash: toDecimalString(was.cash, 2),
          intakeTransfer: toDecimalString(was.broker, 2),
          intakeChannel: original.intakeBankChannel,
        },
        after: {
          intakeCash: toDecimalString(now.cash, 2),
          intakeTransfer: toDecimalString(now.broker, 2),
          intakeChannel: now.broker > 0n ? channel : null,
        },
      },
      tx,
    );
    return { original, changed: true, wasCash: was.broker === 0n };
  }, db);

  if (result.changed) {
    log.info('Transaction payment changed', { reference: result.original.reference });
    emitAsync('transaction.intakeChanged', {
      transactionId: id,
      actorId: actor.id,
      wasCash: result.wasCash,
    });
  }
  return { id, reference: result.original.reference };
}

/**
 * Records that a promised bank transfer actually left.
 *
 * Deliberately moves no money. The bank leg was taken out of the balance the
 * moment it was promised, because a promise that has not yet reduced the
 * balance is one two tellers can both make against the same funds. All that is
 * outstanding by the time anyone reaches this function is proof, so this
 * supplies proof and nothing else.
 *
 * Not the teller's to press. Confirming your own promise is the same person
 * saying both halves, which is the one thing the separation is for.
 */
export async function confirmTransfer(
  id: string,
  actor: Actor,
  db: DbClient = prisma,
): Promise<{ id: string; reference: string; status: TransactionStatus }> {
  if (!actor.permissions.includes('exchange.transfer.confirm')) {
    throw errors.forbidden('exchange.transfer.confirm');
  }

  const result = await withTransaction(async (tx) => {
    const row = await tx.transaction.findUnique({ where: { id } });
    if (!row) throw errors.notFound('Transaction', id);

    if (row.status !== 'PENDING_TRANSFER') {
      throw errors.conflict(
        'This transaction is not waiting on a transfer',
        'errors.notPendingTransfer',
      );
    }

    /*
     * A send the manager has not released cannot be confirmed as sent.
     *
     * Checked here rather than only on the screen because this is the last
     * place before the row claims the coins are gone, and a claim like that
     * must never rest on which button somebody happened to find.
     */
    if (row.approvalState === 'PENDING') {
      throw errors.precondition(
        'A manager has not released this send yet',
        'errors.withdrawalNotApproved',
      );
    }

    /*
     * Claimed only while it is still waiting. A correction or a reversal of the
     * same deal may have committed since the read above; a plain update would
     * then bring the reversed deal back to life beside its replacement. Only
     * one of the two can win, and the loser is told.
     */
    const claimed = await tx.transaction.updateMany({
      where: { id, status: 'PENDING_TRANSFER' },
      data: {
        status: 'POSTED',
        transferConfirmedAt: new Date(),
        transferConfirmedById: actor.id,
      },
    });
    if (claimed.count === 0) {
      throw errors.conflict('This transaction is not waiting on a transfer', 'errors.notPendingTransfer');
    }
    return tx.transaction.findUniqueOrThrow({
      where: { id },
      select: { id: true, reference: true, status: true, toCurrency: true, payoutBankAmount: true },
    });
  }, db);

  await audit.record({
    action: 'UPDATE',
    module: 'exchange',
    entityType: 'Transaction',
    entityId: result.id,
    summaryEn: `Confirmed the bank transfer for ${result.reference}: ${toDecimalString(result.payoutBankAmount, 2)} ${result.toCurrency} left the account`,
    summaryAr: `تأكيد الحوالة البنكية للعملية ${result.reference}: ${toDecimalString(result.payoutBankAmount, 2)} ${result.toCurrency} خرجت من الحساب`,
    actor,
    after: { status: 'POSTED' },
  });

  log.info('Bank transfer confirmed', { reference: result.reference });

  return { id: result.id, reference: result.reference, status: result.status as TransactionStatus };
}

export async function list(filter: TransactionFilter, actor: Actor, db: DbClient = prisma) {
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 25));
  const where = buildWhere(filter, actor);

  const [rows, total] = await Promise.all([
    db.transaction.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        customer: { select: { id: true, code: true, fullNameEn: true, fullNameAr: true } },
        createdBy: { select: { fullNameEn: true, fullNameAr: true } },
        reversalOf: { select: { id: true, reference: true } },
        reversedBy: { select: { id: true, reference: true } },
      },
    }),
    db.transaction.count({ where }),
  ]);

  return { rows, total, page, pageSize };
}

/** The teller's own recent work, for reprinting a receipt from the tool itself. */
export async function recentFor(
  actor: Actor,
  options: { limit?: number; type?: TransactionType } = {},
  db: DbClient = prisma,
) {
  return db.transaction.findMany({
    // His own entries — not the reversing rows a deletion leaves behind.
    where: {
      createdById: actor.id,
      reversalOfId: null,
      // The machine's exchanges include those paid with a withdrawal from the machine.
      ...(options.type === 'EXCHANGE'
        ? { type: { in: ['EXCHANGE', 'ATM_EXCHANGE'] } }
        : options.type
          ? { type: options.type }
          : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: Math.min(options.limit ?? 8, 50),
    select: {
      id: true,
      reference: true,
      type: true,
      status: true,
      fromCurrency: true,
      fromAmount: true,
      toCurrency: true,
      toAmount: true,
      createdAt: true,
      businessDayId: true,
      transferConfirmedAt: true,
      counterpartyName: true,
      customer: { select: { fullNameEn: true, fullNameAr: true } },
    },
  });
}

export async function getById(id: string, actor: Actor, db: DbClient = prisma) {
  const transaction = await db.transaction.findUnique({
    where: { id },
    include: {
      customer: true,
      createdBy: { select: { id: true, fullNameEn: true, fullNameAr: true, username: true } },
      branch: true,
      receipts: true,
      chainTransaction: true,
      depositRequest: { select: { id: true, reference: true } },
      payoutWallet: { select: { id: true, label: true, labelAr: true, network: true } },
      reversalOf: { select: { id: true, reference: true } },
      reversedBy: { select: { id: true, reference: true } },
      movements: {
        orderBy: { createdAt: 'asc' },
        include: { drawer: { select: { currencyCode: true, nameEn: true, nameAr: true } } },
      },
    },
  });
  if (!transaction) throw errors.notFound('Transaction', id);

  if (
    !actor.permissions.includes('exchange.transaction.viewAll') &&
    transaction.createdById !== actor.id
  ) {
    throw errors.forbidden('exchange.transaction.viewAll');
  }

  return transaction;
}

/** Today's totals, for the manager's oversight screen. */
export async function todaySummary(db: DbClient = prisma) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);

  const [byType, profit, reversals] = await Promise.all([
    db.transaction.groupBy({
      by: ['type'],
      where: { status: 'POSTED', createdAt: { gte: start } },
      _count: { _all: true },
    }),
    db.transaction.aggregate({
      where: { status: 'POSTED', createdAt: { gte: start } },
      _sum: { profitAmount: true },
    }),
    db.transaction.count({ where: { status: 'REVERSED', createdAt: { gte: start } } }),
  ]);

  return {
    byType: byType.map((entry) => ({ type: entry.type, count: entry._count._all })),
    profit: profit._sum.profitAmount ?? 0n,
    reversals,
  };
}

/** Whether the machine or the counter may run at all right now. */
export async function requireBranch(actor: Actor): Promise<string> {
  if (actor.branchId) return actor.branchId;

  const branch = await prisma.branch.findFirst({ where: { isActive: true }, orderBy: { code: 'asc' } });
  if (!branch) throw errors.precondition('No branch is configured', 'errors.noBranch');
  return branch.id;
}

/**
 * The bank half of a posting, in words, for the audit line.
 *
 * Empty when nothing went through the broker, so an ordinary cash trade reads
 * exactly as it always did and the sentence only grows where there is
 * something to say.
 */
function describeBroker(
  payout: { cash: bigint; broker: bigint },
  intake: { cash: bigint; broker: bigint },
  input: RecordInput,
  locale: 'en' | 'ar',
): string {
  const parts: string[] = [];

  if (payout.broker > 0n) {
    const amount = `${toDecimalString(payout.broker, 2)} ${input.toCurrency}`;
    const where = input.payoutChannel ? ` → ${input.payoutChannel}` : '';
    parts.push(
      locale === 'en'
        ? `${amount} of it by transfer${where}`
        : `منها ${amount} حوالة${where}`,
    );
  }

  if (intake.broker > 0n) {
    const amount = `${toDecimalString(intake.broker, 2)} ${input.fromCurrency}`;
    const where = input.intakeChannel ? ` ← ${input.intakeChannel}` : '';
    parts.push(
      locale === 'en'
        ? `${amount} of it paid by transfer${where}`
        : `ودفع منها ${amount} حوالة${where}`,
    );
  }

  if (parts.length === 0) return '';

  const who = input.counterpartyName?.trim();
  const phone = input.counterpartyPhone?.trim();
  if (who) parts.push(locale === 'en' ? `for ${who}${phone ? ` (${phone})` : ''}` : `لـ${who}${phone ? ` (${phone})` : ''}`);

  return ` — ${parts.join(locale === 'en' ? ', ' : '، ')}`;
}
