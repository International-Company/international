import 'server-only';
import { prisma, withTransaction, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { toDecimalString } from '@/core/money/money';
import { createLogger } from '@/core/logger/logger';
import { nextReference } from '@/modules/sequence/reference';
import * as audit from '@/modules/audit/audit.service';
import * as notifications from '@/modules/notifications/notifications.service';
import * as settings from '@/modules/settings/settings.service';
import * as cutoff from '@/modules/ledger/cutoff.service';
import { quoteExchange, type RateChannel } from './rates.service';
import { currentOpenDay } from './business-day.service';
import { HOME_CURRENCY } from '@/lib/home-currency';

/**
 * الاستثناء السعري — breaking the board for one deal, before it is struck.
 *
 * A teller meets a customer who will walk over an agura and asks to shade the
 * price. The manager says yes or no **while looking at what the office pays for
 * the currency**, so the question he answers is "are we still above cost?"
 * rather than "does that seem reasonable?".
 *
 * What makes it safe is not the approval. It is that the approval cannot
 * outlive the moment it was given — an approved price with no leash quietly
 * becomes a standing discount, spent tomorrow on a different customer at a
 * different amount by a different teller, and nobody would ever see it happen.
 * So it expires in minutes, names the pair and the channel and caps the amount,
 * can be spent once, and is stamped on the deal it was spent on. Every one of
 * those is checked again at the instant the money moves, not at the moment the
 * button was pressed.
 *
 * Two things this deliberately is not:
 *
 *   - **It is not an approval of the transaction.** The price is approved
 *     before the deal; the deal still posts the moment it is recorded. The
 *     drafts-and-approvals system that was deleted is not coming back.
 *   - **It is not a rate the browser sends.** The teller sends this row's id
 *     and nothing else. The server reads the rate from here, so a screen left
 *     open, edited, or replayed cannot name its own price.
 *
 * ## Which way is "worse"
 *
 * A quote is expressed as: one unit of `fromCurrency` buys `rate` units of
 * `toCurrency`. The office hands out the `toCurrency`, so **a higher rate is
 * always worse for the office**, in both directions of a pair. That single fact
 * is what lets one comparison serve everywhere here: a request must be above
 * the board (below it needs no permission), and the deal is above cost while it
 * stays below the cost rate.
 */

const log = createLogger('exchange:price-exception');

export const EXCEPTION_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'USED',
  'EXPIRED',
  'CANCELLED',
] as const;
export type ExceptionStatus = (typeof EXCEPTION_STATUSES)[number];

const ONE = 100000000n;

export interface Actor {
  id: string;
  name: string;
  ip?: string | null;
  userAgent?: string | null;
  sessionId?: string;
  permissions: string[];
  branchId?: string | null;
}

export const REQUEST_PERMISSION = 'exchange.priceException.request';
export const APPROVE_PERMISSION = 'exchange.priceException.approve';

// ---------------------------------------------------------------------------
// How people read the price
// ---------------------------------------------------------------------------

/**
 * Whether people read this pair's rate upside down.
 *
 * Rates here are what one unit of the currency paid in buys. A customer selling
 * dollars is quoted "1 USD = 3.60 ILS", which is exactly that. A customer
 * buying them pays shekels, so the stored rate is dollars per shekel — 0.2778 —
 * while everyone at the counter still says "3.60". Every price a person types
 * or reads for such a deal is turned over at the door, and only there.
 *
 * The base is the currency that is not the shekel; between two others, the one
 * the board lists first.
 */
export async function readInverted(
  fromCurrency: string,
  toCurrency: string,
  db: DbClient = prisma,
): Promise<boolean> {
  if (toCurrency === HOME_CURRENCY) return false;
  if (fromCurrency === HOME_CURRENCY) return true;
  const row = await db.exchangeRate.findFirst({
    where: {
      OR: [
        { baseCode: fromCurrency, quoteCode: toCurrency },
        { baseCode: toCurrency, quoteCode: fromCurrency },
      ],
    },
    select: { baseCode: true },
  });
  return row?.baseCode === toCurrency;
}

/** A rate turned over: 3.60 becomes 0.27777778 and back, rounded rather than cut. */
export function flipRate(rate: bigint): bigint {
  return rate > 0n ? (ONE * ONE + rate / 2n) / rate : 0n;
}

/** A stored rate as people read it, to four places as the board shows it. */
export function asPrice(rate: bigint | null, inverted: boolean): string | null {
  if (rate === null) return null;
  const read = inverted ? flipRate(rate) : rate;
  return (((read + 5_000n) / 10_000n) * 10_000n).toString();
}

/** The pair an approval is for, to read a price given for it. */
export async function pairOf(id: string, db: DbClient = prisma) {
  const row = await db.priceException.findUnique({
    where: { id },
    select: { fromCurrency: true, toCurrency: true },
  });
  if (!row) throw errors.notFound('PriceException', id);
  return row;
}

/**
 * The price a teller's approval grants, for showing the customer what it comes to
 * before the deal is recorded — read, never spent. Null when it is not theirs, has
 * lapsed, or is for another pair: the screen then shows the board, as recording
 * would refuse it anyway.
 */
export async function previewRate(
  id: string,
  input: { actorId: string; fromCurrency: string; toCurrency: string },
  db: DbClient = prisma,
): Promise<{ channel: RateChannel; rate: bigint } | null> {
  const row = await db.priceException.findUnique({ where: { id } });
  if (
    !row ||
    row.status !== 'APPROVED' ||
    row.approvedRate === null ||
    row.requestedById !== input.actorId ||
    (row.expiresAt && row.expiresAt.getTime() <= Date.now()) ||
    row.fromCurrency !== input.fromCurrency ||
    row.toCurrency !== input.toCurrency
  ) {
    return null;
  }
  return { channel: row.channel === 'BROKER' ? 'BROKER' : 'CASH', rate: row.approvedRate };
}

/** The pair and its prices as words for a notice or the audit, the way they are read. */
async function priceWords(fromCurrency: string, toCurrency: string, db: DbClient) {
  const flip = await readInverted(fromCurrency, toCurrency, db);
  return {
    pair: flip ? `${toCurrency}/${fromCurrency}` : `${fromCurrency}/${toCurrency}`,
    price: (rate: bigint | null) => toDecimalString(BigInt(asPrice(rate ?? 0n, flip)!), 4),
  };
}

/** A price as people typed it, as the rate stored and traded on. */
export function fromPrice(price: bigint, inverted: boolean): bigint {
  return inverted ? flipRate(price) : price;
}

// ---------------------------------------------------------------------------
// Cost
// ---------------------------------------------------------------------------

/**
 * What the office carries this trade at, as a rate.
 *
 * Derived from the cut-off rates rather than invented here, because those are
 * the numbers the manager already approves and the ledger already values the
 * position with. Anything else would give him a second cost to argue with.
 *
 * Both currencies are held in base-currency terms, so the cost of turning one
 * into the other is the ratio between them.
 */
export async function costRateFor(
  fromCurrency: string,
  toCurrency: string,
  db: DbClient = prisma,
): Promise<bigint | null> {
  const rates = await cutoff.ratesOn(new Date(), db);
  const from = rates.get(fromCurrency);
  const to = rates.get(toCurrency);
  // No cut-off means the manager has not said what this currency is worth, and
  // a cost invented in its absence would be worse than no cost at all.
  if (!from || !to || to.rate === 0n) return null;
  return (from.rate * ONE) / to.rate;
}

// ---------------------------------------------------------------------------
// Asking
// ---------------------------------------------------------------------------

export interface RequestInput {
  fromCurrency: string;
  toCurrency: string;
  channel: RateChannel;
  /** The most the customer will hand over on this leg. */
  maxFromAmount: bigint;
  /** The price the teller wants, as `toCurrency` per one `fromCurrency`. */
  requestedRate: bigint;
  reason?: string | null;
  /**
   * Typed into the dollar's price on the exchange screen rather than asked for.
   * It may then also go the office's way, within the same percentage.
   */
  direct?: boolean;
}

/**
 * Whether a price in the office's favour stays within the teller's room: no
 * further below the board than the office's percentage. Unlimited, any.
 */
export function withinOwnRoomBelow(input: {
  requestedRate: bigint;
  boardRate: bigint;
  selfPercent: number;
  unlimited?: boolean;
}): boolean {
  if (input.unlimited) return true;
  if (!(input.selfPercent > 0)) return false;
  const basisPoints = BigInt(Math.round(input.selfPercent * 100));
  return input.requestedRate * 10_000n >= input.boardRate * (10_000n - basisPoints);
}

/**
 * Whether a teller may apply this price himself, without the manager.
 *
 * Rates here are `toCurrency` per one `fromCurrency`, and the office hands out
 * the `toCurrency` — so a higher rate is always the customer's gain. It may:
 * when it is no further above the board than the office's percentage, and not
 * at or past the cost the office carries the currency at. With no cost known
 * (no cut-off approved yet), the percentage alone holds it.
 */
export function mayGrantOwn(input: {
  requestedRate: bigint;
  boardRate: bigint;
  costRate: bigint | null;
  selfPercent: number;
  /** The office lets the teller set any special price himself. */
  unlimited?: boolean;
  /** Every special price waits for the manager, whatever the rest allows. */
  askManager?: boolean;
}): boolean {
  if (input.askManager) return false;
  if (input.unlimited) return true;
  if (!(input.selfPercent > 0)) return false;
  const basisPoints = BigInt(Math.round(input.selfPercent * 100));
  const withinRoom = input.requestedRate * 10_000n <= input.boardRate * (10_000n + basisPoints);
  const aboveCost = input.costRate === null || input.requestedRate < input.costRate;
  return withinRoom && aboveCost;
}

export async function request(input: RequestInput, actor: Actor, db: DbClient = prisma) {
  if (!actor.permissions.includes(REQUEST_PERMISSION)) {
    throw errors.forbidden(REQUEST_PERMISSION);
  }
  if (!actor.branchId) {
    throw errors.precondition('No branch is assigned', 'errors.noBranch');
  }
  if (input.maxFromAmount <= 0n || input.requestedRate <= 0n) {
    throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  }
  if (input.fromCurrency === input.toCurrency) {
    throw errors.precondition('Both sides are the same currency', 'errors.sameCurrencyPair');
  }
  const words = await priceWords(input.fromCurrency, input.toCurrency, db);

  // Priced through the same path the deal will take, so the board figure the
  // manager sees is the one the teller was actually quoted.
  const board = await quoteExchange(
    input.fromCurrency,
    input.toCurrency,
    input.maxFromAmount,
    input.channel,
    db,
  );

  /*
   * A price better than the board needs nobody's permission, and letting one
   * through here would fill the manager's screen with requests that are not
   * requests — which is how a queue that matters becomes one that is skimmed.
   */
  // Typed on the screen in the office's favour: no concession, so nobody need be asked.
  const inOurFavour = input.requestedRate <= board.rate;
  if (inOurFavour && !input.direct) {
    throw errors.precondition(
      'That is at or better than the board — no approval is needed',
      'errors.exceptionNotAConcession',
    );
  }
  if (input.requestedRate === board.rate) {
    throw errors.precondition('That is the board’s own price', 'errors.exceptionSameAsBoard');
  }

  const [reference, day, selfPercent, cost, minutes, unlimited, asksManager] = await Promise.all([
    nextReference('PEX', db),
    currentOpenDay(actor.branchId, db, actor),
    settings.getNumber('exchange.priceException.selfGrantPercent', db),
    costRateFor(input.fromCurrency, input.toCurrency, db),
    settings.getNumber('exchange.priceException.minutes', db),
    settings.getBoolean('exchange.priceException.tellerSetsPrice', db),
    settings.getBoolean('exchange.priceException.askManager', db),
  ]);

  /*
   * A small special price the teller may give himself.
   *
   * Within the office's percentage of the board, and never at or past what the
   * currency costs the office, it applies at once — the regular customer does
   * not wait for the manager to look up. It is still everything a granted price
   * is: one use, a few minutes, this pair, this channel, this amount, stamped
   * on the deal and charged to the teller in his evaluation. Only the person
   * saying yes changes, and the manager is told it happened.
   *
   * Beyond the percentage, or where a known cost says it would lose money, it
   * is a request like any other — unless the office has let the teller set any
   * special price himself, in which case it always applies at once and the
   * manager is told, loudly when it is at or past cost.
   *
   * All of that only while the office has not said that every special price
   * waits for the manager. Whoever may approve one is not asked to: there may be
   * no second manager, and nobody approves their own.
   */
  const selfGranted = inOurFavour
    ? withinOwnRoomBelow({ requestedRate: input.requestedRate, boardRate: board.rate, selfPercent, unlimited })
    : mayGrantOwn({
        requestedRate: input.requestedRate,
        boardRate: board.rate,
        costRate: cost,
        selfPercent,
        unlimited,
        askManager: asksManager && !actor.permissions.includes(APPROVE_PERMISSION),
      });
  // In the office's favour beyond the room: refused, there is nobody to ask for it.
  if (inOurFavour && !selfGranted) {
    throw errors.precondition(
      'That price is further from the board than a teller may go',
      'errors.tellerPriceTooFar',
      { limit: selfPercent },
    );
  }
  const belowCost = cost !== null && input.requestedRate >= cost;
  const grantedBy = unlimited ? 'the teller, as the office allows' : `the teller's own ${selfPercent}%`;

  const row = await db.priceException.create({
    data: {
      reference,
      status: selfGranted ? 'APPROVED' : 'PENDING',
      branchId: actor.branchId,
      businessDayId: day?.id ?? null,
      requestedById: actor.id,
      fromCurrency: input.fromCurrency,
      toCurrency: input.toCurrency,
      channel: input.channel,
      maxFromAmount: input.maxFromAmount,
      boardRate: board.rate,
      requestedRate: input.requestedRate,
      reason: input.reason?.trim() || null,
      ...(selfGranted
        ? {
            approvedById: actor.id,
            approvedRate: input.requestedRate,
            costRate: cost,
            decidedAt: new Date(),
            decisionNote: `Set by ${grantedBy} — applied at once${belowCost ? ' (at or past cost)' : ''}`,
            expiresAt: new Date(Date.now() + Math.max(1, minutes) * 60_000),
          }
        : {}),
    },
  });

  if (selfGranted) {
    // The manager hears of it, though nobody waited for him.
    await notifications.notify(
      {
        severity: belowCost ? 'WARNING' : 'INFO',
        eventKey: 'exchange.priceException.selfGranted',
        module: 'exchange',
        titleEn: belowCost ? 'A teller gave a price at or past cost' : 'A teller gave a special price',
        titleAr: belowCost ? 'سعر مميز طبّقه التلر — عند التكلفة أو تحتها' : 'سعر مميز طبّقه التلر',
        bodyEn: `${actor.name} on ${words.pair} at ${words.price(input.requestedRate)} (board ${words.price(board.rate)}) — ${reference}`,
        bodyAr: `${actor.name} على ${words.pair} بسعر ${words.price(input.requestedRate)} (اللوحة ${words.price(board.rate)}) — ${reference}`,
        entityType: 'PriceException',
        entityId: row.id,
        link: '/manage/exceptions',
        createdById: actor.id,
      },
      { permission: APPROVE_PERMISSION, branchId: actor.branchId, exceptUserId: actor.id },
      db,
    );
    await audit.record(
      {
        action: 'CREATE',
        module: 'exchange',
        entityType: 'PriceException',
        entityId: row.id,
        summaryEn: `Gave a special price on ${words.pair}: ${words.price(input.requestedRate)} against a board of ${words.price(board.rate)}, set by ${grantedBy}`,
        summaryAr: `طبّق سعراً مميزاً على ${words.pair}: ${words.price(input.requestedRate)} واللوحة ${words.price(board.rate)}${unlimited ? '' : `، ضمن حد التلر ${selfPercent}%`}`,
        actor,
      },
      db,
    );
    log.info('Price exception self-granted', { reference, pair: `${words.pair}` });
    return row;
  }

  await notifications.notify(
    {
      severity: 'WARNING',
      eventKey: 'exchange.priceException.requested',
      module: 'exchange',
      titleEn: 'A teller is asking to break a price',
      titleAr: 'طلب كسر سعر',
      bodyEn: `${actor.name} on ${words.pair} — ${reference}`,
      bodyAr: `${actor.name} على ${words.pair} — ${reference}`,
      entityType: 'PriceException',
      entityId: row.id,
      link: '/manage/exceptions',
      createdById: actor.id,
    },
    { permission: APPROVE_PERMISSION, branchId: actor.branchId, exceptUserId: actor.id },
    db,
  );

  await audit.record(
    {
      action: 'CREATE',
      module: 'exchange',
      entityType: 'PriceException',
      entityId: row.id,
      summaryEn: `Asked for ${words.pair} at ${words.price(input.requestedRate)} against a board of ${words.price(board.rate)}`,
      summaryAr: `طلب سعر ${words.price(input.requestedRate)} على ${words.pair} واللوحة ${words.price(board.rate)}`,
      actor,
    },
    db,
  );

  log.info('Price exception requested', { reference, pair: `${words.pair}` });
  return row;
}

// ---------------------------------------------------------------------------
// Deciding
// ---------------------------------------------------------------------------

export interface DecisionInput {
  approve: boolean;
  /** What the manager actually grants. Defaults to what was asked. */
  rate?: bigint;
  note?: string | null;
}

export async function decide(
  id: string,
  input: DecisionInput,
  actor: Actor,
  db: DbClient = prisma,
) {
  if (!actor.permissions.includes(APPROVE_PERMISSION)) {
    throw errors.forbidden(APPROVE_PERMISSION);
  }

  const minutes = await settings.getNumber('exchange.priceException.minutes', db);

  return withTransaction(async (tx) => {
    const row = await tx.priceException.findUnique({ where: { id } });
    if (!row) throw errors.notFound('PriceException', id);
    if (row.status !== 'PENDING') {
      throw errors.conflict('This request has already been decided', 'errors.exceptionDecided');
    }
    /*
     * Nobody approves their own. The whole control is that a second person
     * looked at the cost, and a manager who is also serving customers would
     * otherwise be able to grant himself a price with one click.
     */
    if (row.requestedById === actor.id) {
      throw errors.precondition(
        'The person who asked cannot be the person who approves',
        'errors.exceptionSamePerson',
      );
    }

    if (!input.approve) {
      const rejected = await tx.priceException.update({
        where: { id },
        data: {
          status: 'REJECTED',
          approvedById: actor.id,
          decidedAt: new Date(),
          decisionNote: input.note?.trim() || null,
        },
      });
      await announce(rejected, actor, tx);
      return rejected;
    }

    const granted = input.rate ?? row.requestedRate;
    if (granted <= 0n) {
      throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
    }
    /*
     * A manager may grant less than was asked but never more. Granting a worse
     * price than the teller asked for would be the office bidding against
     * itself, and it is far more likely to be a typo.
     */
    if (granted > row.requestedRate) {
      throw errors.precondition(
        'Cannot grant a worse price than the one asked for',
        'errors.exceptionWorseThanAsked',
      );
    }
    if (granted <= row.boardRate) {
      throw errors.precondition(
        'That is at or better than the board — no approval is needed',
        'errors.exceptionNotAConcession',
      );
    }

    const approved = await tx.priceException.update({
      where: { id },
      data: {
        status: 'APPROVED',
        approvedById: actor.id,
        approvedRate: granted,
        // Frozen at the decision, so the record says what he was looking at
        // when he said yes rather than what the cost happens to be later.
        costRate: await costRateFor(row.fromCurrency, row.toCurrency, tx),
        decidedAt: new Date(),
        decisionNote: input.note?.trim() || null,
        expiresAt: new Date(Date.now() + Math.max(1, minutes) * 60_000),
      },
    });

    await announce(approved, actor, tx);
    return approved;
  }, db);
}

/** Tells the teller, and writes it down. */
async function announce(
  row: {
    id: string;
    reference: string;
    status: string;
    requestedById: string;
    fromCurrency: string;
    toCurrency: string;
    approvedRate: bigint | null;
  },
  actor: Actor,
  tx: DbClient,
): Promise<void> {
  const granted = row.status === 'APPROVED';
  const words = await priceWords(row.fromCurrency, row.toCurrency, tx);

  await notifications.notify(
    {
      severity: granted ? 'SUCCESS' : 'INFO',
      eventKey: `exchange.priceException.${granted ? 'approved' : 'rejected'}`,
      module: 'exchange',
      titleEn: granted ? 'Your price was approved' : 'Your price was refused',
      titleAr: granted ? 'وُوفق على السعر' : 'رُفض السعر',
      bodyEn: granted
        ? `${row.reference} — ${words.pair} at ${words.price(row.approvedRate)}`
        : `${row.reference} — ${words.pair}`,
      bodyAr: granted
        ? `${row.reference} — ${words.pair} بسعر ${words.price(row.approvedRate)}`
        : `${row.reference} — ${words.pair}`,
      entityType: 'PriceException',
      entityId: row.id,
      link: '/counter/machine',
      createdById: actor.id,
    },
    { userIds: [row.requestedById] },
    tx,
  );

  await audit.record(
    {
      action: 'UPDATE',
      module: 'exchange',
      entityType: 'PriceException',
      entityId: row.id,
      summaryEn: granted
        ? `Approved ${row.reference} at ${words.price(row.approvedRate)}`
        : `Refused ${row.reference}`,
      summaryAr: granted
        ? `وافق على ${row.reference} بسعر ${words.price(row.approvedRate)}`
        : `رفض ${row.reference}`,
      actor,
    },
    tx,
  );
}

/** The teller withdraws his own request — the customer left. */
export async function cancel(id: string, actor: Actor, db: DbClient = prisma) {
  const row = await db.priceException.findUnique({ where: { id } });
  if (!row) throw errors.notFound('PriceException', id);
  if (row.requestedById !== actor.id) throw errors.forbidden(REQUEST_PERMISSION);
  if (row.status !== 'PENDING' && row.status !== 'APPROVED') {
    throw errors.conflict('This request has already been decided', 'errors.exceptionDecided');
  }

  return db.priceException.update({ where: { id }, data: { status: 'CANCELLED' } });
}

// ---------------------------------------------------------------------------
// Spending it
// ---------------------------------------------------------------------------

export interface ClaimInput {
  id: string;
  fromCurrency: string;
  toCurrency: string;
  channel: RateChannel;
  /** What the customer is actually handing over on this leg. */
  fromAmount: bigint;
}

/**
 * Checks every leash and takes the approval out of circulation, in one step.
 *
 * Called from inside the transaction that records the deal, and it claims the
 * row before the money moves rather than after: two tellers pressing record at
 * the same instant would otherwise both read `APPROVED` and both trade on it.
 * The claim is a conditional update — it only matches a row still approved — so
 * whichever request loses gets no rows back and is refused.
 *
 * Returns the rate the server will use — and the board it was granted against,
 * so the caller can work out what the concession cost while it still knows the
 * amount of the leg. The caller never had a rate of its own.
 */
export async function claim(
  input: ClaimInput,
  actor: Actor,
  tx: DbClient,
): Promise<{ rate: bigint; boardRate: bigint }> {
  const row = await tx.priceException.findUnique({ where: { id: input.id } });
  if (!row) throw errors.notFound('PriceException', input.id);

  const refuse = (message: string, key: string) => errors.precondition(message, key);

  if (row.status !== 'APPROVED' || row.approvedRate === null) {
    throw refuse('That price was not approved', 'errors.exceptionNotApproved');
  }
  // Given to a person standing in front of a customer, not to the branch.
  if (row.requestedById !== actor.id) {
    throw refuse('That approval belongs to another teller', 'errors.exceptionNotYours');
  }
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
    await tx.priceException.update({ where: { id: row.id }, data: { status: 'EXPIRED' } });
    throw refuse('That approval has expired', 'errors.exceptionExpired');
  }
  if (row.fromCurrency !== input.fromCurrency || row.toCurrency !== input.toCurrency) {
    throw refuse('That approval was for a different pair', 'errors.exceptionWrongPair');
  }
  if (row.channel !== input.channel) {
    throw refuse('That approval was for a different way of paying', 'errors.exceptionWrongChannel');
  }
  if (
    input.fromAmount > row.maxFromAmount &&
    !(await settings.getBoolean('exchange.priceException.anyAmount', tx))
  ) {
    throw refuse('That is more than the approval covers', 'errors.exceptionOverAmount');
  }

  // Conditional on still being approved: this is what makes "once" true.
  const claimed = await tx.priceException.updateMany({
    where: { id: row.id, status: 'APPROVED' },
    data: { status: 'USED', usedAt: new Date() },
  });
  if (claimed.count === 0) {
    throw refuse('That approval has already been used', 'errors.exceptionAlreadyUsed');
  }

  return { rate: row.approvedRate, boardRate: row.boardRate };
}

/**
 * Stamps the deal onto the approval, and what the concession cost.
 *
 * The cost is worked out here rather than derived later from the transaction,
 * because later cannot see it: on a split only part of the deal was priced by
 * the approval, and the board it is measured against moves. A teller's
 * evaluation must not rest on a figure that changes when a rate is republished.
 */
export async function stamp(
  id: string,
  transactionId: string,
  conceded: { amount: bigint; currency: string },
  tx: DbClient,
): Promise<void> {
  await tx.priceException.update({
    where: { id },
    data: {
      usedByTransactionId: transactionId,
      concededAmount: conceded.amount,
      concededCurrency: conceded.currency,
    },
  });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/**
 * Moves stale rows out of the queue.
 *
 * Lazily, when somebody looks. A background sweep would be a second thing that
 * decides whether an approval is live, and `claim` already refuses an expired
 * one whatever the column says — this is only so the screens do not show a live
 * badge on something already dead.
 */
export async function sweepExpired(db: DbClient = prisma): Promise<number> {
  const { count } = await db.priceException.updateMany({
    where: { status: 'APPROVED', expiresAt: { lte: new Date() } },
    data: { status: 'EXPIRED' },
  });
  return count;
}

/** Everything a manager still has to answer, oldest first. */
export async function pending(branchId: string | null, db: DbClient = prisma) {
  await sweepExpired(db);
  return db.priceException.findMany({
    where: { status: 'PENDING', ...(branchId ? { branchId } : {}) },
    orderBy: { createdAt: 'asc' },
    include: { requestedBy: { select: { id: true, fullNameEn: true, fullNameAr: true } } },
  });
}

/** What one teller has asked for and what came back. */
export async function mine(userId: string, db: DbClient = prisma) {
  await sweepExpired(db);
  return db.priceException.findMany({
    where: { requestedById: userId, status: { in: ['PENDING', 'APPROVED'] } },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });
}

/** Recently decided, for the manager to look back over. */
export async function recent(branchId: string | null, limit = 20, db: DbClient = prisma) {
  return db.priceException.findMany({
    where: {
      status: { in: ['APPROVED', 'REJECTED', 'USED', 'EXPIRED', 'CANCELLED'] },
      ...(branchId ? { branchId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: Math.min(limit, 100),
    include: {
      requestedBy: { select: { fullNameEn: true, fullNameAr: true } },
      approvedBy: { select: { fullNameEn: true, fullNameAr: true } },
      usedByTransaction: { select: { reference: true } },
    },
  });
}

/**
 * What the board says right now for a pair, so a screen can show the manager
 * the three numbers side by side without pricing an amount it does not have.
 */
export async function boardRateFor(
  fromCurrency: string,
  toCurrency: string,
  channel: RateChannel,
  db: DbClient = prisma,
): Promise<bigint | null> {
  // Whichever way round the pair is published — the engine decides, as it
  // does for the deal itself, so the manager compares against the real price.
  try {
    const priced = await quoteExchange(fromCurrency, toCurrency, ONE, channel, db);
    return priced.rate;
  } catch {
    return null;
  }
}
