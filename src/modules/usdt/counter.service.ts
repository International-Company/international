import 'server-only';
import { prisma, withTransaction, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { convert, MONEY_FACTOR, roundToDecimals, toDecimalString } from '@/core/money/money';
import { createLogger } from '@/core/logger/logger';
import { nextReference } from '@/modules/sequence/reference';
import { quoteExchange, type RateChannel } from '@/modules/exchange/rates.service';
import { transferChannels } from '@/modules/exchange/machine.service';
import * as transactions from '@/modules/exchange/transaction.service';
import * as settings from '@/modules/settings/settings.service';
import { ceilingFor } from '@/modules/users/counter-limit';
import * as audit from '@/modules/audit/audit.service';
import { createCustomer } from '@/modules/customers/customers.service';
import { explorerLinks, syncWallet } from './sync.service';
import { isPercentPair, payoutAtPercent, percentText, validPercent } from './percent-payout';
import {
  applyPayoutEdit,
  applySplitEdit,
  tellerPriceAllowed,
  withinEditLimit,
} from './payout-edit';
import { checkCoinPrice } from './coin-price';
import { providerFor } from './providers';
import * as recognition from './recognition.service';

/**
 * The USDT counter.
 *
 * A customer at the window wants to hand over USDT and walk out with cash. The
 * chain will eventually prove that *somebody* sent USDT to our address; it will
 * never prove it was this person. So the request is recorded before the money
 * moves — the amount, the rate quoted, the window it is expected in — and an
 * arriving transfer is matched against that record rather than against a memory.
 *
 * Everything here is built so that no step guesses. When two transfers could
 * satisfy one request, or one transfer could satisfy two requests, the system
 * refuses to choose and says so.
 */

const log = createLogger('usdt:counter');

export const DEPOSIT_STATUSES = ['OPEN', 'MATCHED', 'COMPLETED', 'EXPIRED', 'CANCELLED'] as const;
export type DepositStatus = (typeof DEPOSIT_STATUSES)[number];

export interface Actor {
  id: string;
  name: string;
  ip?: string | null;
  userAgent?: string | null;
  sessionId?: string;
  permissions: string[];
  branchId?: string | null;
}

/**
 * USDT is quoted to two decimals at the counter, so the reservation nudges by
 * 0.01 — the smallest step a customer can actually be asked to type. Anything
 * finer would be invisible in their wallet and defeat the whole mechanism.
 */
const RESERVATION_STEP = 1_000_000n; // 0.01 at the 1e8 scale
const MAX_RESERVATION_STEPS = 99;

/**
 * How long after expiry a transfer still counts. Customers press send as the
 * countdown runs out, and blocks take time to confirm; refusing money that was
 * plainly sent in good time would be the system's error, not theirs.
 */
const MATCH_GRACE_MS = 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Counter addresses
// ---------------------------------------------------------------------------

/**
 * The addresses the manager has released to the counter, in display order.
 *
 * A monitored wallet is not automatically one we hand out: an office watches
 * addresses belonging to partners and to its own cold storage, and printing one
 * of those on a customer-facing screen would invite money we cannot spend.
 */
export async function counterAddresses(db: DbClient = prisma) {
  const wallets = await db.wallet.findMany({
    where: { isCounterAddress: true, isActive: true },
    orderBy: [{ counterSortOrder: 'asc' }, { label: 'asc' }],
    select: {
      id: true,
      label: true,
      labelAr: true,
      network: true,
      address: true,
      tokenSymbol: true,
      minConfirmations: true,
      drawerId: true,
    },
  });

  return wallets.map((wallet) => ({
    ...wallet,
    explorerUrl: providerFor(wallet.network).explorerUrl(''),
    /** Whether the chain can be queried, or staff must confirm by hand. */
    isAutomatic: providerFor(wallet.network).network !== 'MANUAL',
  }));
}

// ---------------------------------------------------------------------------
// Opening a request
// ---------------------------------------------------------------------------

export interface OpenRequestInput {
  walletId: string;
  branchId: string;
  /** What the customer says they will send, before reservation. */
  amount: bigint;
  payoutCurrency: string;
  customerId?: string | null;
  counterpartyName?: string | null;
  counterpartyPhone?: string | null;
  notes?: string | null;
}

/**
 * Reserves an amount no other live request on this address is waiting for.
 *
 * Two customers sending "500" to the same address within the same hour would
 * otherwise be indistinguishable, and the first to be looked at would be paid
 * twice. Nudging the second to 500.01 makes the chain itself carry the
 * distinction, which no amount of care at the counter can otherwise recover.
 */
async function reserveAmount(tx: DbClient, walletId: string, amount: bigint): Promise<bigint> {
  const live = await tx.usdtDepositRequest.findMany({
    where: { walletId, status: { in: ['OPEN', 'MATCHED'] } },
    select: { expectedAmount: true },
  });

  const taken = new Set(live.map((request) => request.expectedAmount.toString()));

  for (let step = 0; step <= MAX_RESERVATION_STEPS; step++) {
    const candidate = amount + BigInt(step) * RESERVATION_STEP;
    if (!taken.has(candidate.toString())) return candidate;
  }

  throw errors.conflict(
    'Too many requests are open on this address for the same amount',
    'errors.depositNoFreeAmount',
  );
}

export async function openRequest(input: OpenRequestInput, actor: Actor, db: DbClient = prisma) {
  if (!(await settings.getBoolean('usdt.counterEnabled', db))) {
    throw errors.precondition('The USDT counter is switched off', 'errors.counterDisabled');
  }
  if (input.amount <= 0n) {
    throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  }

  const maximum = await ceilingFor(
    actor.id,
    await settings.getMoney('usdt.counterMaxAmount', db),
    db,
  );
  if (maximum > 0n && input.amount > maximum) {
    throw errors.precondition(
      `A counter request cannot exceed ${toDecimalString(maximum, 2)} USDT`,
      'errors.counterAmountTooLarge',
      { maximum: toDecimalString(maximum, 2) },
    );
  }

  const minutes = await settings.getNumber('usdt.counterRequestMinutes', db);

  return withTransaction(async (tx) => {
    const wallet = await tx.wallet.findUnique({ where: { id: input.walletId } });
    if (!wallet) throw errors.notFound('Wallet', input.walletId);
    if (!wallet.isCounterAddress || !wallet.isActive) {
      throw errors.precondition(
        'That address is not available at the counter',
        'errors.notACounterAddress',
      );
    }

    if (input.customerId) {
      const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
      if (!customer) throw errors.notFound('Customer', input.customerId);
      if (customer.isBlocked) {
        throw errors.precondition(
          `Customer ${customer.code} is blocked`,
          'errors.customerBlocked',
        );
      }
    }

    const useUnique = await settings.getBoolean('usdt.counterUniqueAmount', tx);
    const expectedAmount = useUnique
      ? await reserveAmount(tx, wallet.id, input.amount)
      : input.amount;

    // Quote on the reserved amount, not the requested one: the customer is
    // asked to send the reserved figure, so that is what they are paid for.
    // The USDT window pays from the till today. When it learns to settle
    // through the broker it will pass that channel instead.
    const quote = await quoteExchange(
      wallet.tokenSymbol,
      input.payoutCurrency,
      expectedAmount,
      'CASH',
      tx,
    );

    const reference = await nextReference('DEP', tx);

    const request = await tx.usdtDepositRequest.create({
      data: {
        reference,
        walletId: wallet.id,
        network: wallet.network,
        address: wallet.address,
        requestedAmount: input.amount,
        expectedAmount,
        payoutCurrency: input.payoutCurrency,
        quotedRate: quote.rate,
        quotedAmount: quote.toAmount,
        customerId: input.customerId ?? null,
        counterpartyName: input.counterpartyName ?? null,
        counterpartyPhone: input.counterpartyPhone ?? null,
        notes: input.notes ?? null,
        branchId: input.branchId,
        status: 'OPEN',
        expiresAt: new Date(Date.now() + minutes * 60_000),
        createdById: actor.id,
      },
    });

    await audit.record(
      {
        action: 'CREATE',
        module: 'usdt',
        entityType: 'UsdtDepositRequest',
        entityId: request.id,
        summaryEn: `Opened counter request ${reference} for ${toDecimalString(expectedAmount, 2)} ${wallet.tokenSymbol} on ${wallet.network}`,
        summaryAr: `فتح طلب استلام ${reference} بمبلغ ${toDecimalString(expectedAmount, 2)} ${wallet.tokenSymbol} على شبكة ${wallet.network}`,
        actor,
        after: {
          reference,
          expectedAmount: expectedAmount.toString(),
          payoutCurrency: input.payoutCurrency,
          quotedAmount: quote.toAmount.toString(),
        },
      },
      tx,
    );

    return request;
  }, db);
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

export type MatchOutcome =
  | { state: 'WAITING'; confirmations: null }
  /** Seen on chain but not yet final — the teller must not pay out. */
  | { state: 'UNCONFIRMED'; confirmations: number; required: number; txHash: string }
  | { state: 'MATCHED'; chainTransactionId: string; txHash: string; confirmations: number }
  /**
   * A transfer that is plainly this customer's, for a different figure.
   *
   * Offered only when it cannot be anybody else's — see `soleClaimant`. The
   * teller decides; the system will not settle a different amount by itself.
   */
  | {
      state: 'NEAR';
      chainTransactionId: string;
      txHash: string;
      confirmations: number;
      arrived: string;
      expected: string;
      /** Arrived minus expected: negative is short, positive is over. */
      difference: string;
    }
  /** More than one transfer fits. The teller chooses; the system will not. */
  | { state: 'AMBIGUOUS'; candidates: { id: string; txHash: string; amount: string; seenAt: Date }[] };

/**
 * Whether this request is the only thing an unexpected amount could belong to.
 *
 * The reserved amount exists to tell two customers apart. The moment a transfer
 * for some *other* figure is allowed to settle a request, that protection is
 * gone — so it is allowed only where there was nothing to protect against: one
 * live request on this address, and one unclaimed arrival that could serve it.
 *
 * With a second request open the answer is no, however obvious the pairing
 * looks to the person at the counter. Cancel one and the question answers
 * itself; guess, and one day the wrong customer is paid.
 */
async function soleClaimant(
  requestId: string,
  walletId: string,
  db: DbClient,
): Promise<boolean> {
  const others = await db.usdtDepositRequest.count({
    where: { walletId, status: { in: ['OPEN', 'MATCHED'] }, id: { not: requestId } },
  });
  return others === 0;
}

/**
 * Looks for the transfer that satisfies a request.
 *
 * Deliberately narrow: the right amount, to the right address, inside the
 * window, not already spoken for. A transfer that is merely close is not a
 * match — at a counter, "close enough" is how the wrong person gets paid.
 */
export async function checkRequest(
  id: string,
  options: { sync?: boolean } = {},
  db: DbClient = prisma,
): Promise<MatchOutcome> {
  const request = await db.usdtDepositRequest.findUnique({
    where: { id },
    include: { wallet: true },
  });
  if (!request) throw errors.notFound('Deposit request', id);

  if (request.status === 'COMPLETED' || request.status === 'CANCELLED') {
    throw errors.conflict('This request is already settled', 'errors.depositSettled');
  }

  // Poll the chain first, so a customer who just pressed send is not told to
  // wait for the next scheduled sync.
  if (options.sync !== false && providerFor(request.wallet.network).network !== 'MANUAL') {
    await syncWallet(request.walletId, {}, db).catch((error) => {
      log.warn('Counter sync failed; falling back to stored transfers', {
        requestId: id,
        error,
      });
    });
  }

  const windowStart = new Date(request.createdAt.getTime() - 5 * 60_000);
  const windowEnd = new Date(request.expiresAt.getTime() + MATCH_GRACE_MS);

  const candidates = await db.chainTransaction.findMany({
    where: {
      walletId: request.walletId,
      direction: 'IN',
      amount: request.expectedAmount,
      // A Binance account takes every coin: a request waits on the wallet's own.
      ...(request.wallet.network === 'BINANCE' ? { tokenSymbol: request.wallet.tokenSymbol } : {}),
      firstSeenAt: { gte: windowStart, lte: windowEnd },
      // Never take a transfer another request already owns, or one already
      // posted to the ledger by some other route.
      depositRequest: { is: null },
      linkedTransactionId: null,
      mergedTransactionId: null,
    },
    orderBy: { firstSeenAt: 'asc' },
    select: {
      id: true,
      txHash: true,
      amount: true,
      status: true,
      confirmations: true,
      firstSeenAt: true,
    },
  });

  const required = request.wallet.minConfirmations;

  /*
   * Nothing for the figure asked for. Before reporting a blank wait, look for
   * the ordinary human outcome: they sent a different number.
   *
   * A customer told to send 500.01 sends 500, or rounds off the network fee, or
   * types what they meant to send in the first place. Today that is not a match
   * and the teller cancels a request the customer has already paid into. It is
   * the most common way this screen fails, and the money is sitting right there
   * on the address while it happens.
   */
  if (candidates.length === 0) {
    const near = await nearArrival(
      request.id,
      request.walletId,
      windowStart,
      windowEnd,
      required,
      db,
      request.wallet.network === 'BINANCE' ? request.wallet.tokenSymbol : null,
    );
    if (near) {
      return {
        state: 'NEAR',
        chainTransactionId: near.id,
        txHash: near.txHash,
        confirmations: near.confirmations,
        arrived: near.amount.toString(),
        expected: request.expectedAmount.toString(),
        difference: (near.amount - request.expectedAmount).toString(),
      };
    }
    return { state: 'WAITING', confirmations: null };
  }
  const confirmed = candidates.filter(
    (candidate) => candidate.status === 'CONFIRMED' && candidate.confirmations >= required,
  );

  if (confirmed.length > 1) {
    return {
      state: 'AMBIGUOUS',
      candidates: confirmed.map((candidate) => ({
        id: candidate.id,
        txHash: candidate.txHash,
        amount: candidate.amount.toString(),
        seenAt: candidate.firstSeenAt,
      })),
    };
  }

  if (confirmed.length === 1) {
    const match = confirmed[0]!;
    await claim(id, match.id, db);
    return {
      state: 'MATCHED',
      chainTransactionId: match.id,
      txHash: match.txHash,
      confirmations: match.confirmations,
    };
  }

  // Seen, but not yet final. Show the progress rather than a blank wait.
  const pending = candidates[0]!;
  return {
    state: 'UNCONFIRMED',
    confirmations: pending.confirmations,
    required,
    txHash: pending.txHash,
  };
}

/**
 * The one unclaimed arrival on this address that could only be this request's.
 *
 * Confirmed, in the window, unspoken for, and alone — both in the sense that no
 * other transfer is sitting there unclaimed and that no other request is open
 * to claim it. Anything less than alone and this returns nothing: a near miss
 * is a convenience, and a convenience is never worth paying the wrong person.
 */
async function nearArrival(
  requestId: string,
  walletId: string,
  windowStart: Date,
  windowEnd: Date,
  required: number,
  db: DbClient,
  /** Only this coin, on an account that takes every coin. */
  token: string | null = null,
) {
  if (!(await soleClaimant(requestId, walletId, db))) return null;

  const loose = await db.chainTransaction.findMany({
    where: {
      walletId,
      direction: 'IN',
      ...(token ? { tokenSymbol: token } : {}),
      firstSeenAt: { gte: windowStart, lte: windowEnd },
      depositRequest: { is: null },
      linkedTransactionId: null,
      mergedTransactionId: null,
      status: 'CONFIRMED',
      confirmations: { gte: required },
    },
    orderBy: { firstSeenAt: 'asc' },
    take: 2,
    select: { id: true, txHash: true, amount: true, confirmations: true },
  });

  return loose.length === 1 ? loose[0]! : null;
}

/** Binds a transfer to a request, refusing if either has been taken meanwhile. */
async function claim(requestId: string, chainTransactionId: string, db: DbClient): Promise<void> {
  const bound = await db.usdtDepositRequest.updateMany({
    where: { id: requestId, status: 'OPEN' },
    data: { status: 'MATCHED', matchedChainTransactionId: chainTransactionId, matchedAt: new Date() },
  });

  if (bound.count === 0) {
    const current = await db.usdtDepositRequest.findUnique({
      where: { id: requestId },
      select: { status: true, matchedChainTransactionId: true },
    });
    // Already pointing at this transfer is not a conflict, it is the same news
    // arriving twice — two tellers refreshing the same screen.
    if (current?.matchedChainTransactionId === chainTransactionId) return;
    throw errors.conflict('This request is no longer open', 'errors.depositNotOpen');
  }
}

/**
 * Attaches a transfer the teller identified themselves — by pasting the hash
 * from the customer's wallet, or by choosing between ambiguous candidates.
 */
export async function attachTransfer(
  id: string,
  chainTransactionId: string,
  actor: Actor,
  /**
   * Settle the figure that arrived rather than the figure that was asked for.
   *
   * An explicit decision and never a tolerance: there is no amount of drift
   * this system quietly forgives on its own. The teller is looking at the
   * customer, at the difference, and at both numbers, and says yes.
   */
  options: { acceptDifference?: boolean } = {},
  db: DbClient = prisma,
): Promise<void> {
  const [request, transfer] = await Promise.all([
    db.usdtDepositRequest.findUnique({ where: { id }, include: { wallet: true } }),
    db.chainTransaction.findUnique({
      where: { id: chainTransactionId },
      include: { depositRequest: { select: { reference: true } } },
    }),
  ]);

  if (!request) throw errors.notFound('Deposit request', id);
  if (!transfer) throw errors.notFound('Chain transaction', chainTransactionId);

  if (transfer.walletId !== request.walletId) {
    throw errors.precondition(
      'That transfer went to a different address',
      'errors.depositWrongAddress',
    );
  }
  if (transfer.direction !== 'IN') {
    throw errors.precondition('That is an outgoing transfer', 'errors.depositNotIncoming');
  }
  if (transfer.depositRequest) {
    throw errors.conflict(
      `That transfer already settles ${transfer.depositRequest.reference}`,
      'errors.depositAlreadyClaimed',
    );
  }
  if (transfer.linkedTransactionId || transfer.mergedTransactionId) {
    throw errors.conflict('That transfer is already posted', 'errors.depositAlreadyPosted');
  }
  if (transfer.status !== 'CONFIRMED' || transfer.confirmations < request.wallet.minConfirmations) {
    throw errors.precondition(
      'That transfer is not confirmed yet',
      'errors.transferNotConfirmed',
    );
  }
  const differs = transfer.amount !== request.expectedAmount;

  if (differs && !options.acceptDifference) {
    throw errors.precondition(
      `That transfer is ${toDecimalString(transfer.amount, 2)}, not ${toDecimalString(request.expectedAmount, 2)}`,
      'errors.depositAmountMismatch',
      {
        found: toDecimalString(transfer.amount, 2),
        expected: toDecimalString(request.expectedAmount, 2),
      },
    );
  }

  // Saying yes to a different figure is only ever offered where nothing else
  // could have sent it. Checked here and not only where the offer was made:
  // a second request can be opened between the teller reading the screen and
  // pressing the button.
  if (differs && !(await soleClaimant(id, request.walletId, db))) {
    throw errors.conflict(
      'Another request is open on this address — the amount is what tells them apart',
      'errors.depositNotSole',
    );
  }

  await claim(id, chainTransactionId, db);

  await audit.record({
    action: 'UPDATE',
    module: 'usdt',
    entityType: 'UsdtDepositRequest',
    entityId: id,
    summaryEn: differs
      ? `Attached transfer ${transfer.txHash} to counter request ${request.reference} at ${toDecimalString(transfer.amount, 2)} instead of ${toDecimalString(request.expectedAmount, 2)}`
      : `Attached transfer ${transfer.txHash} to counter request ${request.reference}`,
    summaryAr: differs
      ? `ربط التحويل ${transfer.txHash} بطلب الاستلام ${request.reference} على ${toDecimalString(transfer.amount, 2)} بدل ${toDecimalString(request.expectedAmount, 2)}`
      : `ربط التحويل ${transfer.txHash} بطلب الاستلام ${request.reference}`,
    actor,
    after: {
      txHash: transfer.txHash,
      chainTransactionId,
      arrived: transfer.amount.toString(),
      expected: request.expectedAmount.toString(),
    },
  });
}

// ---------------------------------------------------------------------------
// Settlement
// ---------------------------------------------------------------------------

/** A currency's precision, for pricing an amount nobody quoted in advance. */
async function decimalsOf(code: string, db: DbClient): Promise<number> {
  const currency = await db.currency.findUnique({
    where: { code },
    select: { decimals: true },
  });
  if (!currency) throw errors.notFound('Currency', code);
  return currency.decimals;
}

/**
 * Settles a matched request as one transaction: the USDT arrives in the wallet's
 * ledger account and the cash leaves the drawer, priced at the rate the customer
 * was quoted when they were standing there.
 *
 * One movement rather than two, because that is what happened. Splitting it into
 * a receipt and a separate exchange would leave a customer balance that exists
 * for no reason and can be left dangling if the teller is interrupted.
 */
export async function completeRequest(id: string, actor: Actor, db: DbClient = prisma) {
  const request = await db.usdtDepositRequest.findUnique({
    where: { id },
    include: { wallet: true, matchedChainTransaction: true },
  });
  if (!request) throw errors.notFound('Deposit request', id);

  if (request.status === 'COMPLETED') {
    throw errors.conflict('This request is already settled', 'errors.depositSettled');
  }
  if (request.status !== 'MATCHED') {
    throw errors.conflict(
      'No confirmed transfer is attached to this request',
      'errors.depositNotMatched',
    );
  }
  if (!request.matchedChainTransaction) {
    throw errors.conflict('The attached transfer is missing', 'errors.depositNotMatched');
  }
  /*
   * The quantity is what arrived; the price is what was promised.
   *
   * Those are two different questions and they have two different sources. A
   * customer asked for 500.01 who sent 500 is paid for 500 — posting the figure
   * that was *asked for* would put coins in the ledger that nobody sent — but
   * paid at the rate quoted while they stood there, which is the half of the
   * bargain the office owes regardless of what the board did since.
   *
   * When the two amounts agree, which is almost always, this is the quoted
   * payout to the last unit: the same multiplication that produced it.
   */
  const arrived = request.matchedChainTransaction.amount;
  const payout =
    arrived === request.expectedAmount
      ? request.quotedAmount
      : convert(arrived, request.quotedRate, await decimalsOf(request.payoutCurrency, db));

  const created = await transactions.record(
    {
      type: 'USDT_RECEIVE',
      branchId: request.branchId,
      customerId: request.customerId,
      fromCurrency: request.wallet.tokenSymbol,
      fromAmount: arrived,
      toCurrency: request.payoutCurrency,
      toAmount: payout,
      rate: request.quotedRate,
      counterpartyName: request.counterpartyName,
      counterpartyPhone: request.counterpartyPhone,
      notes: request.notes,
    },
    actor,
    db,
  );

  // The posting already committed. These two links must land together or the
  // request would look unsettled while its money sits in the ledger.
  await withTransaction(async (tx) => {
    await tx.usdtDepositRequest.update({
      where: { id },
      data: { status: 'COMPLETED', transactionId: created.id, completedAt: new Date() },
    });
    await tx.chainTransaction.update({
      where: { id: request.matchedChainTransaction!.id },
      data: { linkedTransactionId: created.id, isReconciled: true, processedAt: new Date() },
    });
  }, db);

  await audit.record({
    action: 'POST',
    module: 'usdt',
    entityType: 'UsdtDepositRequest',
    entityId: id,
    summaryEn: `Settled counter request ${request.reference} as ${created.reference}: ${toDecimalString(arrived, 2)} ${request.wallet.tokenSymbol} paid out as ${toDecimalString(payout, 2)} ${request.payoutCurrency}`,
    summaryAr: `تسوية طلب الاستلام ${request.reference} بالعملية ${created.reference}: ${toDecimalString(arrived, 2)} ${request.wallet.tokenSymbol} مقابل ${toDecimalString(payout, 2)} ${request.payoutCurrency}`,
    actor,
    after: { transactionReference: created.reference, transactionId: created.id },
  });

  log.info('Counter request settled', {
    reference: request.reference,
    transaction: created.reference,
  });

  // The sending address learned here too, as on an arrival settled: the next transfer from it is known.
  if (request.customerId && request.matchedChainTransaction.fromAddress) {
    await recognition
      .remember(
        {
          customerId: request.customerId,
          network: request.matchedChainTransaction.network,
          address: request.matchedChainTransaction.fromAddress,
          payout: null,
        },
        db,
      )
      .catch((error) => log.warn('Could not remember the sender for next time', { reference: request.reference, error }));
  }

  return created;
}

export async function cancelRequest(
  id: string,
  reason: string,
  actor: Actor,
  db: DbClient = prisma,
): Promise<void> {
  if (!reason.trim()) {
    throw errors.validation([{ path: 'reason', message: 'A reason is required' }]);
  }

  const request = await db.usdtDepositRequest.findUnique({ where: { id } });
  if (!request) throw errors.notFound('Deposit request', id);

  if (request.status === 'COMPLETED') {
    throw errors.conflict(
      'A settled request cannot be cancelled — reverse the transaction instead',
      'errors.depositSettled',
    );
  }

  const cancelled = await db.usdtDepositRequest.updateMany({
    where: { id, status: { in: ['OPEN', 'MATCHED', 'EXPIRED'] } },
    data: { status: 'CANCELLED', cancelReason: reason },
  });
  if (cancelled.count === 0) {
    throw errors.conflict('This request can no longer be cancelled', 'errors.depositSettled');
  }

  await audit.record({
    action: 'CANCEL',
    module: 'usdt',
    entityType: 'UsdtDepositRequest',
    entityId: id,
    summaryEn: `Cancelled counter request ${request.reference}: ${reason}`,
    summaryAr: `إلغاء طلب الاستلام ${request.reference}: ${reason}`,
    actor,
  });
}

/**
 * Expires requests nobody paid.
 *
 * Only OPEN ones: a MATCHED request has money on the chain behind it, and
 * quietly expiring that would strand a real transfer with no record of who it
 * belonged to.
 */
export async function expireStaleRequests(db: DbClient = prisma): Promise<number> {
  const { count } = await db.usdtDepositRequest.updateMany({
    where: { status: 'OPEN', expiresAt: { lt: new Date() } },
    data: { status: 'EXPIRED' },
  });

  if (count > 0) log.info('Expired counter requests', { count });
  return count;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface RequestFilter {
  status?: DepositStatus | DepositStatus[];
  walletId?: string;
  createdById?: string;
  page?: number;
  pageSize?: number;
}

export async function listRequests(
  filter: RequestFilter,
  actor: Actor,
  db: DbClient = prisma,
) {
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 25));

  const where = {
    ...(filter.status
      ? { status: Array.isArray(filter.status) ? { in: filter.status } : filter.status }
      : {}),
    ...(filter.walletId ? { walletId: filter.walletId } : {}),
    // Without `viewAll` a teller sees only the requests they opened, matching
    // how transactions already behave.
    ...(actor.permissions.includes('exchange.transaction.viewAll')
      ? filter.createdById
        ? { createdById: filter.createdById }
        : {}
      : { createdById: actor.id }),
  };

  const [rows, total] = await Promise.all([
    db.usdtDepositRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        wallet: { select: { label: true, labelAr: true, network: true } },
        customer: { select: { id: true, code: true, fullNameEn: true, fullNameAr: true } },
        createdBy: { select: { fullNameEn: true, fullNameAr: true } },
        transaction: { select: { id: true, reference: true } },
        matchedChainTransaction: { select: { txHash: true, confirmations: true } },
      },
    }),
    db.usdtDepositRequest.count({ where }),
  ]);

  return { rows, total, page, pageSize };
}

export async function getRequest(id: string, actor: Actor, db: DbClient = prisma) {
  const request = await db.usdtDepositRequest.findUnique({
    where: { id },
    include: {
      wallet: true,
      customer: { select: { id: true, code: true, fullNameEn: true, fullNameAr: true } },
      createdBy: { select: { fullNameEn: true, fullNameAr: true } },
      transaction: { select: { id: true, reference: true } },
      matchedChainTransaction: true,
    },
  });
  if (!request) throw errors.notFound('Deposit request', id);

  if (
    !actor.permissions.includes('exchange.transaction.viewAll') &&
    request.createdById !== actor.id
  ) {
    throw errors.forbidden('exchange.transaction.viewAll');
  }

  return request;
}

// ---------------------------------------------------------------------------
// Money that arrived before anyone asked it to
// ---------------------------------------------------------------------------

/**
 * The tray: every transfer sitting on a counter address that nobody has claimed.
 *
 * ## Why this exists
 *
 * The request flow above assumes an order of events — the teller opens a
 * request, *then* the customer sends. Plenty of customers do it the other way.
 * They send from the taxi, they send before they walk in, they send while the
 * teller is still finding the address. Under a request-first design every one
 * of those is a failure: no request exists, so nothing matches, and the money
 * lands on the address and is seen by nobody at all.
 *
 * That last part is the serious half. An unclaimed arrival had no screen. It
 * was in the wallet, in `chain_transactions`, real and spendable — and invisible
 * until somebody thought to reconcile. A counter that cannot see money arriving
 * at its own door is not watching the door.
 *
 * ## What it changes about the work
 *
 * Nothing needs to be opened, reserved, nudged or timed. The money is already
 * here; what is missing is only who it belongs to and what they are owed. So the
 * teller names the customer and the currency and settles, priced at the board
 * *now* — because there is no promise from earlier to honour. The office carries
 * no rate risk on this path at all, which the request path cannot say.
 *
 * The request flow is not replaced. It is still the right tool when a customer
 * is about to send and wants a figure held. This is the right tool when they
 * already have.
 */
export interface Arrival {
  id: string;
  txHash: string;
  amount: bigint;
  confirmations: number;
  required: number;
  /** Whether it may be paid out, or is still settling on the chain. */
  ready: boolean;
  firstSeenAt: Date;
  fromAddress: string | null;
  /** What the notice of it says besides: where it landed, in which block and when. */
  toAddress: string;
  blockNumber: bigint | null;
  blockTimestamp: Date | null;
  explorer: ReturnType<typeof explorerLinks>;
  /**
   * The movement on the public explorer.
   *
   * Carried on every row because the office's word for what arrived is not the
   * only word available, and should not be the only one offered. A teller who
   * can open the transfer on TronScan beside the customer's own wallet has
   * settled the question in front of them rather than asked them to take the
   * screen's word for it.
   */
  explorerUrl: string;
  /**
   * The coin that came: the wallet's own, or — on a Binance account, which
   * takes every coin — another one, paid at a price the teller types.
   */
  coin: string;
  wallet: { id: string; label: string; labelAr: string; network: string; tokenSymbol: string };
  /**
   * Who this sender is, when the counter has settled one from the address
   * before — or that the address is shared and must not be guessed at.
   */
  recognised: recognition.Recognition | null;
}

/** An address read from the chain this recently is read from the table instead. */
const RESYNC_AFTER_MS = 5_000;

/** The chain reads under way, per wallet, kept across requests in this process. */
const globalForReads = globalThis as unknown as { __ifmsArrivalReads?: Map<string, Promise<void>> };
const reading: Map<string, Promise<void>> = (globalForReads.__ifmsArrivalReads ??= new Map());

/**
 * What is waiting, newest first.
 *
 * Only counter addresses. The office watches wallets it does not hand out —
 * cold storage, a partner's — and offering to pay a customer for a movement on
 * one of those would be inviting a teller to give away the office's own money.
 */
export async function unclaimedArrivals(
  options: { sync?: boolean; limit?: number } = {},
  db: DbClient = prisma,
): Promise<Arrival[]> {
  const wallets = await db.wallet.findMany({
    where: { isCounterAddress: true, isActive: true },
    select: { id: true, network: true, lastSyncedAt: true },
  });

  /*
   * Asked of the chain before it is read from the table, so a teller who opens
   * the tray because the customer says "I sent it" sees it appear rather than
   * being told to wait for a scheduled sync. A provider having a bad minute
   * must not empty the tray, so a failure falls through to what is stored.
   *
   * Transfers only, and not an address read a moment ago: every screen open on
   * this log asks on its own timer, and the public tier throttles the whole
   * office once those add up. The balance is the scheduled sync's business.
   */
  if (options.sync !== false) {
    const fresh = Date.now() - RESYNC_AFTER_MS;
    await Promise.all(
      wallets
        .filter((wallet) => providerFor(wallet.network).network !== 'MANUAL')
        .filter((wallet) => !wallet.lastSyncedAt || wallet.lastSyncedAt.getTime() < fresh)
        .map((wallet) => {
          // Every open page asks: those asking at once wait on the one read already going.
          const going = reading.get(wallet.id);
          if (going) return going;
          const read = syncWallet(wallet.id, { skipBalance: true }, db)
            .then(() => undefined)
            .catch((error) =>
              log.warn('Arrivals sync failed; showing what is already stored', {
                walletId: wallet.id,
                error,
              }),
            )
            .finally(() => reading.delete(wallet.id));
          reading.set(wallet.id, read);
          return read;
        }),
    );
  }

  /*
   * An address still carrying a request from the old order is left to it, so
   * one transfer cannot be settled twice at two different prices — once by the
   * request at the rate it held, once from the log at today's board.
   */
  const spokenFor = await db.usdtDepositRequest.findMany({
    where: { status: { in: ['OPEN', 'MATCHED'] } },
    select: { walletId: true },
    distinct: ['walletId'],
  });
  const busy = new Set(spokenFor.map((request) => request.walletId));
  const free = wallets.filter((wallet) => !busy.has(wallet.id));

  const rows = await db.chainTransaction.findMany({
    where: {
      walletId: { in: free.map((wallet) => wallet.id) },
      direction: 'IN',
      depositRequest: { is: null },
      linkedTransactionId: null,
      mergedTransactionId: null,
    },
    orderBy: { firstSeenAt: 'desc' },
    take: options.limit ?? 20,
    select: {
      id: true,
      txHash: true,
      amount: true,
      splitSettled: true,
      status: true,
      confirmations: true,
      firstSeenAt: true,
      fromAddress: true,
      toAddress: true,
      blockNumber: true,
      blockTimestamp: true,
      tokenSymbol: true,
      wallet: {
        select: {
          id: true,
          label: true,
          labelAr: true,
          network: true,
          tokenSymbol: true,
          minConfirmations: true,
        },
      },
    },
  });

  // One read for every sender on the page, not one per row.
  const known = await recognition.recognise(
    rows.map((row) => ({ network: row.wallet.network, address: row.fromAddress })),
    db,
  );

  return rows.map((row) => ({
    id: row.id,
    txHash: row.txHash,
    // What is left to pay for: all of it, or the rest after the first of two deals.
    amount: row.amount - row.splitSettled,
    splitFrom: row.splitSettled > 0n ? row.amount : null,
    confirmations: row.confirmations,
    required: row.wallet.minConfirmations,
    ready: row.status === 'CONFIRMED' && row.confirmations >= row.wallet.minConfirmations,
    firstSeenAt: row.firstSeenAt,
    fromAddress: row.fromAddress,
    toAddress: row.toAddress,
    blockNumber: row.blockNumber,
    blockTimestamp: row.blockTimestamp,
    explorer: explorerLinks(row.wallet.network, row.txHash, []),
    explorerUrl: providerFor(row.wallet.network).explorerUrl(row.txHash),
    coin: arrivedCoin(row.tokenSymbol, row.wallet),
    wallet: {
      id: row.wallet.id,
      label: row.wallet.label,
      labelAr: row.wallet.labelAr,
      network: row.wallet.network,
      tokenSymbol: row.wallet.tokenSymbol,
    },
    recognised: row.fromAddress
      ? (known.get(recognition.recognitionKey(row.wallet.network, row.fromAddress)) ?? null)
      : null,
  }));
}

/**
 * What an arrival would pay, through each way of paying it.
 *
 * ## Why both prices come back together
 *
 * The office charges differently depending on which balance the money leaves
 * from — notes out of the till are one price, a transfer the broker makes is
 * another. So a payout does not have "a price"; it has one per channel, and
 * asking the server twice would let the board move between the two answers and
 * price a split at rates that were never simultaneously true. This is the same
 * arrangement the exchange machine uses, for the same reason.
 *
 * Priced here rather than through the general quote endpoint because a teller
 * does not hold `exchange.rate.view` — deliberately, so the sidebar stays their
 * own tools. The counter has always priced inside `usdt.counter.use`, on the
 * server, and this is that.
 */
export async function quoteArrival(
  chainTransactionId: string,
  payoutCurrency: string,
  db: DbClient = prisma,
  /** Others to be settled with it: the price is for all of them together. */
  alsoArrivals: string[] = [],
  /** Split in two: the coins the first deal pays for, priced alone. */
  splitCoins?: bigint,
  /** Another coin than the wallet's: what one of it is worth in the wallet's, as the teller typed. */
  coinPrice?: bigint,
): Promise<{
  amount: string;
  payoutCurrency: string;
  /** Priced through the till. Null when no cash rate is published. */
  cash: { toAmount: string; rate: string } | null;
  /** Priced through the broker. Null when no broker rate is published. */
  broker: { toAmount: string; rate: string } | null;
  /**
   * For USDT into dollars: the manager's percentages, as a starting point the
   * teller may change. Blank where the manager has set none. Absent otherwise.
   */
  percent?: { cash: string; broker: string };
  /** How far from the computed figure the teller may change it, in percent. Zero: no limit. */
  editLimit: number;
}> {
  const transfer = await db.chainTransaction.findUnique({
    where: { id: chainTransactionId },
    select: {
      amount: true,
      splitSettled: true,
      direction: true,
      tokenSymbol: true,
      wallet: { select: { tokenSymbol: true, isCounterAddress: true, network: true } },
    },
  });

  if (!transfer) throw errors.notFound('Chain transaction', chainTransactionId);
  const foreign = arrivedCoin(transfer.tokenSymbol, transfer.wallet) !== transfer.wallet.tokenSymbol;
  if (!transfer.wallet.isCounterAddress) {
    throw errors.precondition(
      'That address is not available at the counter',
      'errors.notACounterAddress',
    );
  }
  if (transfer.direction !== 'IN') {
    throw errors.precondition('That is an outgoing transfer', 'errors.depositNotIncoming');
  }

  const others = alsoArrivals.length
    ? await db.chainTransaction.findMany({
        where: { id: { in: alsoArrivals } },
        select: { amount: true },
      })
    : [];
  const left = transfer.amount - transfer.splitSettled;
  const coins = foreign
    ? inWalletCoin(left, coinPrice, alsoArrivals.length > 0 || splitCoins !== undefined)
    : splitCoins !== undefined && splitCoins > 0n && splitCoins < left
      ? splitCoins
      : others.reduce((sum, row) => sum + row.amount, left);

  const currency = payoutCurrency.toUpperCase();
  const editLimit = await settings.getNumber('usdt.payoutEditLimit', db);

  if (isPercentPair(transfer.wallet.tokenSymbol, currency)) {
    const [cash, broker] = await Promise.all([
      settings.getNumber('usdt.usdPercentCash', db),
      settings.getNumber('usdt.usdPercentBroker', db),
    ]);
    // There is no board to read: both ways of paying are open, and the screen
    // works the figure out from the percentage as it is typed.
    const whole = { toAmount: coins.toString(), rate: MONEY_FACTOR.toString() };
    return {
      amount: coins.toString(),
      payoutCurrency: currency,
      cash: whole,
      broker: whole,
      percent: {
        cash: cash > 0 ? String(cash) : '',
        broker: broker > 0 ? String(broker) : '',
      },
      editLimit,
    };
  }

  const price = async (channel: RateChannel) => {
    try {
      const quote = await quoteExchange(
        transfer.wallet.tokenSymbol,
        currency,
        coins,
        channel,
        db,
      );
      return { toAmount: quote.toAmount.toString(), rate: quote.rate.toString() };
    } catch {
      // A pair priced for the till and not for the broker is an ordinary state,
      // not an error — the teller is simply not offered that way of paying.
      return null;
    }
  };

  const [cash, broker] = await Promise.all([price('CASH'), price('BROKER')]);

  return {
    amount: coins.toString(),
    payoutCurrency: currency,
    cash,
    broker,
    editLimit,
  };
}

/**
 * How the customer is paid for the coins they sent.
 *
 * The same three the exchange machine offers, and the same meaning: `CASH` is
 * notes out of the till, `BROKER` is a transfer the broker makes on the
 * office's behalf, `SPLIT` is part each. A teller who has learned the control
 * on one screen has learned it on both.
 */
export const PAYOUT_MODES = ['CASH', 'BROKER', 'SPLIT'] as const;
export type PayoutMode = (typeof PAYOUT_MODES)[number];

export interface SettleArrivalInput {
  branchId: string;
  /**
   * The transfer split into two deals: the coins this first one pays for. The
   * rest stays waiting on the transfer for the second, recorded on its own.
   */
  splitCoins?: bigint;
  /** Other transfers to the same address, settled with this one as a single deal. */
  alsoArrivals?: string[];
  payoutCurrency: string;
  /** Which balance the money leaves from. Defaults to the till. */
  mode?: PayoutMode;
  /**
   * For a split: how much of the **arrived USDT** settles through the broker.
   *
   * Expressed on the coins rather than on the cash for the reason the machine
   * expresses it that way: the two channels price differently, so the amount
   * handed over is not known until both parts have been priced and therefore
   * cannot be the thing divided.
   */
  brokerShare?: bigint;
  /**
   * For a split, in place of `brokerShare`: what goes by transfer, in the money
   * paid out. The coins it takes at the transfer's price are worked out here.
   */
  brokerPayout?: bigint;
  /** USDT into dollars: the percentage taken on what is paid in notes. */
  percentCash?: bigint;
  /** USDT into dollars: the percentage taken on what is paid by transfer. */
  percentBroker?: bigint;
  /** What the customer is paid in all, when the teller changed the computed figure. */
  payoutEdit?: bigint;
  /** Paid part each: the teller's own figure for each part, in place of `payoutEdit`. */
  payoutEditCash?: bigint;
  payoutEditBank?: bigint;
  /** Into shekels: the teller's own price per coin on what is paid in notes. */
  priceCash?: bigint;
  /** Into shekels: the teller's own price per coin on what is paid by transfer. */
  priceBroker?: bigint;
  /** Another coin than the wallet's: what one of it is worth in the wallet's, as the teller typed. */
  coinPrice?: bigint;
  /** Which of the broker's accounts the transfer is instructed to. */
  payoutChannel?: string | null;
  /** The account on that channel the customer is paid to. Required for a transfer. */
  payoutAccount?: string | null;
  customerId?: string | null;
  counterpartyName?: string | null;
  counterpartyPhone?: string | null;
  /**
   * With no customer chosen, make one from the name and phone given — so the
   * next transfer from this address is recognised. A customer already holding
   * that phone is used rather than duplicated.
   */
  saveCustomer?: boolean;
  /**
   * A gold customer paying with USDT: what the coins are worth is credited to
   * the gold section's account, not counted out of the till. Paid in notes'
   * terms (the till's price), and named: the section has to know whose gold.
   */
  gold?: boolean;
  notes?: string | null;
}

/**
 * Pays a customer for money that is already on the address.
 *
 * Priced now, because nothing was promised earlier. That is the whole
 * difference from `completeRequest`, and it happens to fall in the office's
 * favour rather than the customer's — which is the honest trade for a customer
 * who chose to send before agreeing a price.
 */
export async function settleArrival(
  chainTransactionId: string,
  input: SettleArrivalInput,
  actor: Actor,
  db: DbClient = prisma,
) {
  if (!(await settings.getBoolean('usdt.counterEnabled', db))) {
    throw errors.precondition('The USDT counter is switched off', 'errors.counterDisabled');
  }

  const transfer = await db.chainTransaction.findUnique({
    where: { id: chainTransactionId },
    include: {
      wallet: true,
      depositRequest: { select: { reference: true } },
    },
  });

  if (!transfer) throw errors.notFound('Chain transaction', chainTransactionId);
  if (!transfer.wallet.isCounterAddress || !transfer.wallet.isActive) {
    throw errors.precondition(
      'That address is not available at the counter',
      'errors.notACounterAddress',
    );
  }
  if (transfer.direction !== 'IN') {
    throw errors.precondition('That is an outgoing transfer', 'errors.depositNotIncoming');
  }
  if (transfer.depositRequest) {
    throw errors.conflict(
      `That transfer already settles ${transfer.depositRequest.reference}`,
      'errors.depositAlreadyClaimed',
    );
  }
  if (transfer.linkedTransactionId || transfer.mergedTransactionId) {
    throw errors.conflict('That transfer is already posted', 'errors.depositAlreadyPosted');
  }
  if (
    transfer.status !== 'CONFIRMED' ||
    transfer.confirmations < transfer.wallet.minConfirmations
  ) {
    throw errors.precondition('That transfer is not confirmed yet', 'errors.transferNotConfirmed');
  }

  /*
   * Split into two deals: the first pays for part of the coins and leaves the
   * rest on the transfer; the second, recorded on its own, pays for what is
   * left. Never with others merged in, and never all or none of it.
   */
  const remaining = transfer.amount - transfer.splitSettled;
  const splitCoins = input.splitCoins ?? null;
  if (splitCoins !== null) {
    if ((input.alsoArrivals ?? []).length > 0) {
      throw errors.precondition('A transfer split in two is not merged with others', 'errors.splitNotMerged');
    }
    if (splitCoins <= 0n || splitCoins >= remaining) {
      throw errors.precondition(
        'The first part must be some of the coins, not all or none of them',
        'errors.splitShareOutOfRange',
      );
    }
  }

  /*
   * Several transfers, one deal: what the customer sent in parts is priced and
   * paid as the sum. Each must be free to settle on its own terms and be the same
   * coin. They may have reached different addresses: a deal moves the coin's
   * drawer, not an address, and each address's balance is read from its chain.
   */
  const ids = [...new Set(input.alsoArrivals ?? [])].filter((id) => id !== chainTransactionId);
  const others = ids.length
    ? await db.chainTransaction.findMany({
        where: { id: { in: ids } },
        include: {
          depositRequest: { select: { id: true } },
          wallet: { select: { tokenSymbol: true, network: true, isCounterAddress: true, isActive: true, minConfirmations: true } },
        },
      })
    : [];
  if (
    others.length !== ids.length ||
    others.some(
      (row) =>
        row.wallet.tokenSymbol !== transfer.wallet.tokenSymbol ||
        // The same coin that came, not only the same wallet's coin.
        arrivedCoin(row.tokenSymbol, row.wallet) !== arrivedCoin(transfer.tokenSymbol, transfer.wallet) ||
        !row.wallet.isCounterAddress ||
        !row.wallet.isActive ||
        row.direction !== 'IN' ||
        row.depositRequest ||
        row.linkedTransactionId ||
        row.mergedTransactionId ||
        row.splitSettled > 0n ||
        row.status !== 'CONFIRMED' ||
        row.confirmations < row.wallet.minConfirmations,
    )
  ) {
    throw errors.precondition(
      'Those transfers cannot be settled together',
      'errors.arrivalsNotMergeable',
    );
  }
  /*
   * Another coin — BNB, TRX, USDC on a Binance account — is paid as what it is
   * worth in the wallet's own at the teller's price, and the deal says what came
   * and at what price. Whole and alone: never split, never merged.
   */
  const coin = arrivedCoin(transfer.tokenSymbol, transfer.wallet);
  const foreign = coin !== transfer.wallet.tokenSymbol;
  const totalCoins = foreign
    ? inWalletCoin(remaining, input.coinPrice, splitCoins !== null || others.length > 0)
    : (splitCoins ?? others.reduce((sum, row) => sum + row.amount, remaining));
  // Held to the world's price: never above it, below it only by the margin allowed.
  const market = foreign ? await checkCoinPrice(coin, transfer.wallet.tokenSymbol, input.coinPrice!) : null;
  const coinNote = foreign
    ? `وصل ${coinText(remaining)} ${coin} بسعر ${coinText(input.coinPrice!)} = ${toDecimalString(totalCoins, 2)} ${transfer.wallet.tokenSymbol}` +
      (market ? ` · السعر العالمي ${coinText(market.price)} (Binance)` : ' · بلا سعر عالمي وقتها')
    : '';
  // Said on the deal: which part of the transfer it is.
  const splitNote =
    splitCoins !== null
      ? `الحركة 1 من 2 — ${toDecimalString(splitCoins, 2)} من ${toDecimalString(transfer.amount, 2)} ${transfer.wallet.tokenSymbol}`
      : transfer.splitSettled > 0n
        ? `الحركة 2 من 2 — الباقي ${toDecimalString(remaining, 2)} من ${toDecimalString(transfer.amount, 2)} ${transfer.wallet.tokenSymbol}`
        : '';
  const mergedParts =
    others.length > 0
      ? [transfer, ...others]
          .sort((a, b) => a.firstSeenAt.getTime() - b.firstSeenAt.getTime())
          .map((row) => toDecimalString(row.amount, 2).replace(/\.00$/, ''))
          .join(' + ')
      : null;

  // The same ceiling the request path enforces. A teller's limit is a limit on
  // the teller, not on one of the two doors into the same work.
  const maximum = await ceilingFor(
    actor.id,
    await settings.getMoney('usdt.counterMaxAmount', db),
    db,
  );
  if (maximum > 0n && totalCoins > maximum) {
    throw errors.precondition(
      `A counter request cannot exceed ${toDecimalString(maximum, 2)} USDT`,
      'errors.counterAmountTooLarge',
      { maximum: toDecimalString(maximum, 2) },
    );
  }

  /*
   * Who this is for.
   *
   * A walk-in with a name and a phone becomes a customer when the teller asks
   * for it, because that is what lets the next transfer from this address be
   * recognised. The phone is the identity here: a customer already holding it
   * is the same person, and a second record for them would split their
   * history and make every later address ambiguous.
   */
  let customerId = input.customerId ?? null;
  const name = input.counterpartyName?.trim() ?? '';
  const phone = input.counterpartyPhone?.trim() ?? '';
  // Only an existing customer is looked up here. A new one is made last, once
  // every check has passed, so a refused settlement leaves no stray record.
  let createNew = false;
  if (!customerId && input.saveCustomer && name && phone) {
    if (!actor.permissions.includes('customers.create')) {
      throw errors.forbidden('customers.create');
    }
    const existing = await db.customer.findFirst({ where: { phone }, select: { id: true } });
    if (existing) customerId = existing.id;
    else createNew = true;
  }

  if (customerId) {
    const customer = await db.customer.findUnique({ where: { id: customerId } });
    if (!customer) throw errors.notFound('Customer', customerId);
    if (customer.isBlocked) {
      throw errors.precondition(`Customer ${customer.code} is blocked`, 'errors.customerBlocked');
    }
  }

  /*
   * Each part priced through the balance it actually leaves from.
   *
   * A bank payout is not the till's money with a different label on it: the
   * broker holds it, charges his own price for moving it, and the office's
   * position with him is what changes. Paying every USDT receipt out of the
   * till — which is what this did until now — quietly overstated the cash
   * counted at close by every transfer the office had promised.
   *
   * A split is therefore two trades at two prices settled as one transaction,
   * not one trade divided. Exactly what the exchange machine does.
   */
  const mode = input.mode ?? 'CASH';
  const gold = input.gold === true;
  if (gold && mode !== 'CASH') {
    throw errors.precondition('Credited to the gold section whole, not by transfer', 'errors.goldWhole');
  }
  if (gold && !input.customerId && !input.counterpartyName?.trim()) {
    throw errors.precondition('Say whose gold this pays for', 'errors.goldNeedsName');
  }
  let brokerShare =
    mode === 'SPLIT' ? (input.brokerShare ?? 0n) : mode === 'BROKER' ? totalCoins : 0n;

  /*
   * USDT into dollars is priced at a percentage the teller confirms, each way
   * of paying with its own. The percentage comes from the request and is
   * checked here: it is a price, and the screen is not trusted to have held to
   * it. What it takes off the coins is the office's profit on the deal.
   */
  const byPercent = isPercentPair(transfer.wallet.tokenSymbol, input.payoutCurrency);
  const atPercent = async (share: bigint, percent: bigint | undefined) => {
    if (percent === undefined) {
      throw errors.precondition('Say what percentage applies', 'errors.percentRequired');
    }
    if (!validPercent(percent)) {
      throw errors.precondition('That percentage cannot be used', 'errors.percentOutOfRange');
    }
    const target = await db.currency.findUnique({
      where: { code: input.payoutCurrency },
      select: { decimals: true },
    });
    const toAmount = payoutAtPercent(share, percent, target?.decimals ?? 2);
    return {
      toAmount,
      profit: share - toAmount,
      rate: (toAmount * MONEY_FACTOR) / share,
      rateId: null as string | null,
    };
  };

  /*
   * The board's price, or the teller's own for this customer. Theirs is applied
   * over the board rather than instead of it, so the margin given up shows as a
   * smaller profit, and it is held to the same limit as a changed amount: 3.65
   * mistyped as 36.5 would pay out ten times the money.
   */
  const priceNotes: string[] = [];
  const atBoard = async (share: bigint, channel: RateChannel, typed: bigint | undefined) => {
    const board = await quoteExchange(
      transfer.wallet.tokenSymbol,
      input.payoutCurrency,
      share,
      channel,
      db,
    );
    if (typed === undefined || typed === board.rate) return board;
    if (!tellerPriceAllowed(input.payoutCurrency)) {
      throw errors.precondition(
        'A teller’s own price is only for shekels',
        'errors.tellerPriceNotHere',
      );
    }
    const limit = await settings.getNumber('usdt.payoutEditLimit', db);
    if (typed <= 0n) {
      throw errors.precondition('That price cannot be used', 'errors.tellerPriceInvalid');
    }
    if (!withinEditLimit(board.rate, typed, limit)) {
      throw errors.precondition(
        'That price is too far from the board',
        'errors.tellerPriceTooFar',
        { limit: String(limit) },
      );
    }
    priceNotes.push(
      `سعر التلر ${channel === 'CASH' ? 'نقدي' : 'بنكي'} ${toDecimalString(typed, 4)} بدل ${toDecimalString(board.rate, 4)}`,
    );
    return quoteExchange(
      transfer.wallet.tokenSymbol,
      input.payoutCurrency,
      share,
      channel,
      db,
      typed,
    );
  };

  /*
   * A split given by what goes by transfer, in the money paid out: its share of
   * the coins is what buys that much at the transfer's price, and the rest is
   * paid in notes at the till's. The transfer is then exactly the figure typed.
   */
  let brokerPayout: bigint | null = null;
  if (mode === 'SPLIT' && input.brokerPayout !== undefined) {
    const target = await db.currency.findUnique({
      where: { code: input.payoutCurrency },
      select: { decimals: true },
    });
    brokerPayout = roundToDecimals(input.brokerPayout, target?.decimals ?? 2);
    const whole = byPercent
      ? await atPercent(totalCoins, input.percentBroker)
      : await atBoard(totalCoins, 'BROKER', input.priceBroker);
    brokerShare =
      brokerPayout > 0n && whole.toAmount > 0n ? (brokerPayout * totalCoins) / whole.toAmount : 0n;
  }

  if (mode === 'SPLIT' && (brokerShare <= 0n || brokerShare >= totalCoins)) {
    throw errors.precondition(
      'The transferred share must be part of the amount, not all or none of it',
      'errors.splitShareOutOfRange',
    );
  }

  const cashShare = totalCoins - brokerShare;

  const priced = await Promise.all([
    cashShare > 0n
      ? byPercent
        ? atPercent(cashShare, input.percentCash)
        : atBoard(cashShare, 'CASH', input.priceCash)
      : null,
    brokerShare > 0n
      ? byPercent
        ? atPercent(brokerShare, input.percentBroker)
        : atBoard(brokerShare, 'BROKER', input.priceBroker)
      : null,
  ]);
  const [cashLeg, brokerLeg] = priced;

  // The percentage is kept with the deal: the rate alone only implies it.
  const percentNote = byPercent
    ? [
        cashLeg && input.percentCash !== undefined
          ? `نقدي ${percentText(input.percentCash)}%`
          : null,
        brokerLeg && input.percentBroker !== undefined
          ? `بنكي ${percentText(input.percentBroker)}%`
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  const computedTotal = (cashLeg?.toAmount ?? 0n) + (brokerLeg?.toAmount ?? 0n);

  /*
   * The teller's own figure, when they changed it. It changes the deal and not
   * only the message, so the books, the receipt and the group all say what is
   * paid; what it gives or takes comes out of the office's profit. The computed
   * figure stays on the record beside it.
   */
  let payCash = cashLeg?.toAmount ?? 0n;
  let payBank = brokerLeg && brokerPayout !== null ? brokerPayout : (brokerLeg?.toAmount ?? 0n);
  let editNote = '';
  if (
    input.payoutEditCash !== undefined &&
    input.payoutEditBank !== undefined &&
    payCash > 0n &&
    payBank > 0n
  ) {
    const target = await db.currency.findUnique({
      where: { code: input.payoutCurrency },
      select: { decimals: true },
    });
    const places = target?.decimals ?? 2;
    const edited = {
      cash: roundToDecimals(input.payoutEditCash, places),
      bank: roundToDecimals(input.payoutEditBank, places),
    };
    if (edited.cash !== payCash || edited.bank !== payBank) {
      const limit = await settings.getNumber('usdt.payoutEditLimit', db);
      const applied = applySplitEdit({ cash: payCash, bank: payBank }, edited, limit);
      if (typeof applied === 'string') {
        throw errors.precondition(`That amount cannot be paid: ${applied}`, applied, {
          limit: String(limit),
        });
      }
      const legsText = (legs: { cash: bigint; bank: bigint }) =>
        `${toDecimalString(legs.cash + legs.bank, 2)} (بنكي ${toDecimalString(legs.bank, 2)} + نقدي ${toDecimalString(legs.cash, 2)})`;
      editNote = `عدّل التلر المبلغ من ${legsText({ cash: payCash, bank: payBank })} إلى ${legsText(applied)}`;
      payCash = applied.cash;
      payBank = applied.bank;
    }
  } else if (input.payoutEdit !== undefined) {
    const target = await db.currency.findUnique({
      where: { code: input.payoutCurrency },
      select: { decimals: true },
    });
    const edited = roundToDecimals(input.payoutEdit, target?.decimals ?? 2);
    if (edited !== computedTotal) {
      const limit = await settings.getNumber('usdt.payoutEditLimit', db);
      const applied = applyPayoutEdit({ cash: payCash, bank: payBank }, edited, limit);
      if (typeof applied === 'string') {
        throw errors.precondition(
          `That amount cannot be paid: ${applied}`,
          applied,
          { limit: String(limit) },
        );
      }
      payCash = applied.cash;
      payBank = applied.bank;
      editNote = `عدّل التلر المبلغ من ${toDecimalString(computedTotal, 2)} إلى ${toDecimalString(edited, 2)}`;
    }
  }

  const toAmount = payCash + payBank;
  const profit = (cashLeg?.profit ?? 0n) + (brokerLeg?.profit ?? 0n) - (toAmount - computedTotal);

  /*
   * Where the transfer is instructed to, checked against the list the manager
   * keeps. Required whenever the broker is paying any of it: the office keeps
   * no ledger per account, but the instruction that leaves for the broker has
   * to say which one, and this is where that is captured.
   */
  let account: string | null = null;
  if (brokerLeg) {
    const allowed = await transferChannels(db);
    account = input.payoutChannel?.trim() ?? '';
    if (!account) {
      throw errors.precondition('Say where the transfer is going', 'errors.transferChannelRequired');
    }
    if (!allowed.includes(account)) {
      throw errors.precondition(
        `${account} is not a destination the counter offers`,
        'errors.transferChannelUnknown',
        { channel: account },
      );
    }
  }

  /*
   * And the account on it. A channel without one is an instruction nobody can
   * carry out — "send 320 through PalPay" says nothing about to whom — so a
   * transfer is refused without it rather than recorded and asked about later.
   */
  const payoutAccount = brokerLeg ? (input.payoutAccount?.trim() ?? '') : '';
  if (brokerLeg && !payoutAccount) {
    throw errors.precondition(
      'Say which account the transfer goes to',
      'errors.transferAccountRequired',
    );
  }

  /*
   * A split has no single rate. The blended one — what the customer actually
   * got per coin — is what belongs on the receipt, because it is the only rate
   * that describes the trade they made. `rateId` points at a published row only
   * when exactly one was used.
   */
  const single =
    editNote !== '' ? null : brokerLeg === null ? cashLeg : cashLeg === null ? brokerLeg : null;
  const rate =
    single?.rate ?? (totalCoins > 0n ? (toAmount * MONEY_FACTOR) / totalCoins : 0n);

  if (createNew) {
    customerId = (
      await createCustomer(
        { fullNameEn: name, fullNameAr: name, phone, branchId: input.branchId },
        actor,
        db,
      )
    ).id;
  }

  // The section's account in the money it is credited in, opened the first time it is.
  if (gold) await ensureGoldAccount(input.payoutCurrency, db);

  const created = await transactions.record(
    {
      type: gold ? 'USDT_GOLD' : 'USDT_RECEIVE',
      branchId: input.branchId,
      customerId,
      fromCurrency: transfer.wallet.tokenSymbol,
      fromAmount: totalCoins,
      toCurrency: input.payoutCurrency,
      toAmount,
      payout: { cash: payCash, bank: payBank },
      payoutChannel: account,
      payoutAccount: payoutAccount || null,
      rate,
      rateId: single?.rateId ?? null,
      profitAmount: profit,
      counterpartyName: input.counterpartyName ?? null,
      counterpartyPhone: input.counterpartyPhone ?? null,
      mergedParts,
      notes:
        [gold ? 'اعتماد لقسم الذهب — مقابل شراء ذهب' : '', coinNote, splitNote, mergedParts && `دمج تحويلات: ${mergedParts}`, percentNote && `النسبة: ${percentNote}`, ...new Set(priceNotes), editNote, input.notes]
          .filter(Boolean)
          .join(' — ') || null,
    },
    actor,
    db,
  );

  // Claimed only after the posting exists. The other order would mark the money
  // spoken for and then leave it stranded if the posting failed.
  if (splitCoins !== null) {
    // What the first part took, against another teller settling the transfer at this moment.
    const marked = await db.chainTransaction.updateMany({
      where: {
        id: chainTransactionId,
        linkedTransactionId: null,
        mergedTransactionId: null,
        splitSettled: transfer.splitSettled,
      },
      data: { splitSettled: transfer.splitSettled + splitCoins, splitTransactionId: created.id },
    });
    if (marked.count !== 1) {
      throw errors.conflict('That transfer is already posted', 'errors.depositAlreadyPosted');
    }
  } else if (others.length > 0) {
    // All or none, against another teller settling one of them at this moment.
    const claimed = await db.chainTransaction.updateMany({
      where: { id: { in: ids }, linkedTransactionId: null, mergedTransactionId: null },
      data: { mergedTransactionId: created.id, isReconciled: true, processedAt: new Date() },
    });
    const first = await db.chainTransaction.updateMany({
      where: { id: chainTransactionId, linkedTransactionId: null, mergedTransactionId: null },
      data: { linkedTransactionId: created.id, isReconciled: true, processedAt: new Date() },
    });
    if (claimed.count !== ids.length || first.count !== 1) {
      throw errors.conflict('One of those transfers is already posted', 'errors.depositAlreadyPosted');
    }
  } else {
    await db.chainTransaction.update({
      where: { id: chainTransactionId },
      data: { linkedTransactionId: created.id, isReconciled: true, processedAt: new Date() },
    });
  }

  /*
   * What this settlement taught, for the next one: the address is this
   * customer's, and — if paid by transfer — this is where they are paid.
   *
   * After the posting and outside it. Forgetting is an inconvenience for the
   * next transfer; failing a settlement the customer has already been paid for
   * because the memory could not be written would be a real problem.
   */
  if (customerId) {
    try {
      await recognition.remember(
        {
          customerId,
          network: transfer.network,
          address: transfer.fromAddress || null,
          payout: account && payoutAccount ? { channel: account, account: payoutAccount } : null,
        },
        db,
      );
    } catch (error) {
      log.warn('Could not remember the sender for next time', { txHash: transfer.txHash, error });
    }
  }

  await audit.record({
    action: 'POST',
    module: 'usdt',
    entityType: 'ChainTransaction',
    entityId: chainTransactionId,
    summaryEn: `Settled arrival ${transfer.txHash} as ${created.reference}: ${toDecimalString(totalCoins, 2)} ${transfer.wallet.tokenSymbol} paid out as ${toDecimalString(toAmount, 2)} ${input.payoutCurrency} via ${mode.toLowerCase()}${account ? ` to ${account}` : ''}`,
    summaryAr: `صرف تحويل واصل ${transfer.txHash} بالعملية ${created.reference}: ${toDecimalString(totalCoins, 2)} ${transfer.wallet.tokenSymbol} مقابل ${toDecimalString(toAmount, 2)} ${input.payoutCurrency}${account ? ` عبر ${account}` : ''}`,
    actor,
    after: {
      transactionReference: created.reference,
      transactionId: created.id,
      ...(editNote
        ? { computedPayout: computedTotal.toString(), paidPayout: toAmount.toString() }
        : {}),
      ...(mergedParts ? { mergedParts } : {}),
    },
  }, db);

  log.info('Arrival settled', { txHash: transfer.txHash, transaction: created.reference });

  return created;
}

/**
 * The teller saying an address sends for more than one person.
 *
 * Any teller at the counter may: the harm it prevents — one customer's coins
 * filled in under another's name — happens at the counter, and marking costs
 * nothing but a little typing on the next arrival from it.
 */
/**
 * The gold section's account in one currency: the treasury's, allowed below
 * zero, since below zero is what it reads — what the office owes the section.
 */
async function ensureGoldAccount(currency: string, db: DbClient) {
  const existing = await db.drawer.findUnique({
    where: { ownerKey_currencyCode_kind: { ownerKey: 'TREASURY', currencyCode: currency, kind: 'GOLD' } },
  });
  if (existing) return;
  const row = await db.currency.findUniqueOrThrow({ where: { code: currency } });
  await db.drawer
    .create({
      data: {
        ownerKey: 'TREASURY',
        currencyCode: currency,
        kind: 'GOLD',
        nameAr: `حساب قسم الذهب — ${row.nameAr}`,
        nameEn: `${row.nameEn} — gold section`,
        allowNegative: true,
        sortOrder: row.sortOrder * 10 + 7,
      },
    })
    // Opened at the same moment by another teller: theirs is the one.
    .catch(() => undefined);
}

/**
 * The coin a transfer brought. A chain wallet reads one coin, so its own; a
 * Binance account takes every coin, so what Binance named.
 */
function arrivedCoin(tokenSymbol: string, wallet: { network: string; tokenSymbol: string }): string {
  if (wallet.network !== 'BINANCE') return wallet.tokenSymbol;
  return tokenSymbol.trim().toUpperCase() || wallet.tokenSymbol;
}

/** Up to eight places, without the zeros after: 0.5 BNB, not 0.50000000. */
function coinText(value: bigint): string {
  return toDecimalString(value, 8).replace(/\.?0+$/, '');
}

/** Another coin, at the teller's price per coin, as so much of the wallet's own. */
function inWalletCoin(amount: bigint, price: bigint | undefined, splitOrMerged: boolean): bigint {
  if (splitOrMerged) {
    throw errors.precondition('Another coin is paid whole and alone', 'errors.coinNotSplit');
  }
  if (price === undefined || price <= 0n) {
    throw errors.precondition('Say what one coin is worth', 'errors.coinPriceRequired');
  }
  const worth = (amount * price) / MONEY_FACTOR;
  if (worth <= 0n) throw errors.precondition('Say what one coin is worth', 'errors.coinPriceRequired');
  return worth;
}

export async function markAddressShared(
  input: { network: string; address: string },
  actor: Actor,
  db: DbClient = prisma,
): Promise<{ marked: true }> {
  if (!actor.permissions.includes('usdt.counter.use')) {
    throw errors.forbidden('usdt.counter.use');
  }
  const address = input.address.trim();
  if (!address) throw errors.validation([{ path: 'address', message: 'An address is required' }]);

  await recognition.markShared({ network: input.network, address, markedById: actor.id }, db);
  await audit.record(
    {
      action: 'UPDATE',
      module: 'usdt',
      entityType: 'SharedAddress',
      entityId: address,
      summaryEn: `Marked ${address} as a shared address — no customer is filled in from it`,
      summaryAr: `عُلِّم العنوان ${address} مشتركاً — لا يُملأ منه اسم أي عميل`,
      actor,
      after: { network: input.network, address },
    },
    db,
  );
  return { marked: true };
}
