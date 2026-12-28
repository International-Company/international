import 'server-only';
import { prisma, withTransaction, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { toDecimalString } from '@/core/money/money';
import * as drawers from '@/modules/drawers/drawer.service';
import { formatFigure } from '@/modules/whatsapp/report-command';
import { requireOpenDay } from './business-day.service';
import { emitAsync } from '@/core/events/bus';
import * as audit from '@/modules/audit/audit.service';
import * as settings from '@/modules/settings/settings.service';
import { intakeShares } from './intake-split';
import { transferChannels } from './machine.service';
import { isSentRemittance } from './transaction-types';
import { listActiveRates, quoteExchange } from './rates.service';
import { exchangeProfit, pairFor } from './second-currency';
import { divideScaled } from '@/core/money/money';
import { MAX_PROOFS, readProofImage, type ProofKind } from './proof-image';
import * as transactions from './transaction.service';
import type { Actor } from './transaction.service';

/**
 * Remittances, sent and received.
 *
 * The branch does not deliver these itself. A correspondent company does — it
 * publishes a price for each of its destinations, the branch sells above that
 * price, and the gap is the margin. So a remittance is not a conversion; it is
 * two figures in one currency, and the difference between them is the whole
 * commercial content of the transaction.
 *
 * That difference is why both figures are entered rather than derived. The
 * commission takes several forms depending on the destination and the amount —
 * a flat fee here, a percentage there, sometimes only a worse rate — and a
 * system that insisted on one formula would be wrong for most of them. What
 * cannot vary is that the customer paid one number and the correspondent is
 * owed another, so those are what get recorded.
 *
 * Sending is final the moment it leaves. The correspondent is the one obliged
 * to deliver, and the branch has no relationship with whoever ultimately pays
 * it out, so there is nothing for the branch to wait on and no pending state.
 */

/** Where a remittance can go, as the manager keeps the list. */
export async function destinations(db: DbClient = prisma): Promise<string[]> {
  const raw = await settings.getString('remittance.destinations', db);
  return [
    ...new Set(
      raw
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  ];
}

export interface RemittanceConfig {
  destinations: string[];
  /** The office's accounts a customer can pay into. */
  transferChannels: string[];
  /** The price list, for the screen to work a sum out from. */
  prices: {
    id: string;
    destination: string;
    currency: string;
    chargeKind: string;
    chargeValue: bigint;
    costKind: string;
    costValue: bigint;
  }[];
  currencies: { code: string; nameEn: string; nameAr: string; symbol: string; decimals: number }[];
  /** The board's cash prices, for the price of a part paid in other money. */
  rates: { baseCode: string; quoteCode: string; buyRate: bigint; sellRate: bigint; midRate: bigint }[];
}

/**
 * What the counter screen needs before anyone types anything.
 *
 * Only cash currencies: a remittance is handed over and paid out in notes, and
 * USDT reaches the branch by a different road with its own screen.
 */
export async function config(db: DbClient = prisma): Promise<RemittanceConfig> {
  const [list, channels, prices, currencies, board] = await Promise.all([
    destinations(db),
    transferChannels(db),
    db.remittancePrice.findMany({
      orderBy: [{ destination: 'asc' }, { currency: 'asc' }],
      select: {
        id: true,
        destination: true,
        currency: true,
        chargeKind: true,
        chargeValue: true,
        costKind: true,
        costValue: true,
      },
    }),
    db.currency.findMany({
      where: { isActive: true, kind: 'FIAT' },
      orderBy: { sortOrder: 'asc' },
      select: { code: true, nameEn: true, nameAr: true, symbol: true, decimals: true },
    }),
    listActiveRates(db),
  ]);

  const rates = board
    .filter((rate) => rate.channel === 'CASH')
    .map(({ baseCode, quoteCode, buyRate, sellRate, midRate }) => ({ baseCode, quoteCode, buyRate, sellRate, midRate }));
  return { destinations: list, transferChannels: channels, prices, currencies, rates };
}

/** What a PayPal remittance says in place of a destination: it goes through the account. */
export const PAYPAL_DESTINATION = 'باي بال';

interface Common {
  currency: string;
  destination: string;
  /** Through the office's PayPal account rather than the correspondent. */
  paypal?: boolean;
  branchId: string;
  customerId?: string | null;
  counterpartyName?: string | null;
  counterpartyPhone?: string | null;
  notes?: string | null;
}

export interface SendInput extends Common {
  /** What the customer hands over in total, commission included. */
  collected: bigint;
  /** What the correspondent charges for it, or nothing when that is not known yet. */
  cost: bigint | null;
  /** The customer paid by transfer, into this one of the office's accounts. Otherwise notes. */
  intakeChannel?: string | null;
  /**
   * Paid both ways: this much by transfer into `intakeChannel`, the rest in notes.
   * Nothing here means the whole sum came the one way.
   */
  intakeTransfer?: bigint | null;
  /** What reaches the beneficiary, in the money it arrives in. For showing only. */
  deliveredAmount?: bigint | null;
  deliveredUnit?: string | null;
  /** A photo of what the customer paid, as base64. */
  proof?: string | null;
  /** A photo of who the remittance is for, as base64. */
  beneficiary?: string | null;
  /**
   * Part of it handed over in other money: which, how much, and the office
   * account it was transferred into — nothing for notes — beside `own`, what was
   * taken in the remittance's own money. No price is typed: the other money stands
   * for the rest of the sum, and is recorded as an exchange of its own at the
   * price that makes, whose proceeds go into the remittance.
   *
   * With `fee`, it is the commission instead: the sum is paid in full in the
   * remittance's money, as without it, and the other money is taken on top and
   * kept whole — no price, and `own` is not read.
   */
  second?: { currency: string; amount: bigint; own: bigint; fee?: boolean; channel?: string | null } | null;
}

export interface ReceiveInput extends Common {
  /** What the branch hands to the customer. */
  paid: bigint;
  /** What the correspondent credits the branch for handling it. */
  credited: bigint;
  /**
   * PayPal only: the money it is paid out in, when not the dollars that came in
   * — shekels, mostly. `paid` is then in this currency.
   */
  payCurrency?: string | null;
  /**
   * Paid out in other money at the board's rate, whatever the network: a
   * notice taken from WhatsApp is dollars in, shekels to the customer's bank.
   */
  convert?: boolean;
  /** What the sender paid abroad, in the money they paid it in — 1500 جنيه. For showing only. */
  sentAmount?: bigint | null;
  sentUnit?: string | null;
  /** A photo of the notice of the transfer, as base64. */
  notice?: string | null;
  /**
   * The part of `paid` sent by transfer to a bank or a wallet, the rest in notes.
   * Nothing here pays it all in notes.
   */
  payoutBank?: bigint | null;
  /** Which bank or wallet, from the counter's list, and the account on it. */
  payoutChannel?: string | null;
  payoutAccount?: string | null;
  /** Who collects it here: name, number and identity card. */
  recipientName?: string | null;
  recipientPhone?: string | null;
  recipientIdNumber?: string | null;
}

async function check(input: Common, amounts: bigint[], db: DbClient): Promise<void> {
  if (amounts.some((amount) => amount <= 0n)) {
    throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  }

  // PayPal has no list of destinations: the money goes through the one account.
  if (input.paypal) {
    // The account holds dollars; there is no PayPal balance in anything else.
    if (input.currency !== 'USD') {
      throw errors.precondition('PayPal remittances are in dollars', 'errors.paypalDollarsOnly');
    }
    return;
  }
  const allowed = await destinations(db);
  const destination = input.destination.trim();
  if (!destination) {
    throw errors.precondition('Say where it is going', 'errors.destinationRequired');
  }
  if (!allowed.includes(destination)) {
    throw errors.precondition(
      `${destination} is not a destination the counter offers`,
      'errors.destinationUnknown',
      { destination },
    );
  }
}

/**
 * A remittance leaving: the customer pays here, the correspondent delivers there.
 *
 * Cash comes in and the correspondent balance goes down — the branch now owes
 * them what they will pay out. That balance is allowed to run negative for
 * exactly this reason, and it is the only honest way to record it: without it,
 * the cash the customer handed over would look like money that arrived from
 * nowhere.
 */
export async function send(input: SendInput, actor: Actor, db: DbClient = prisma) {
  /*
   * Without a price yet the correspondent is held at the whole sum, the most they
   * can be owed, so their balance is never understated. `addPrice` gives back the
   * difference once the price is known, and a reversal mirrors whichever stands.
   */
  const pricePending = input.cost === null;
  const delivered = input.deliveredAmount && input.deliveredAmount > 0n ? input.deliveredAmount : null;
  const cost = input.cost ?? input.collected;
  await check(input, [input.collected, cost], db);

  if (cost > input.collected) {
    throw errors.precondition(
      `Charging ${toDecimalString(cost, 2)} to collect ${toDecimalString(input.collected, 2)} loses money on the transfer`,
      'errors.remittanceBelowCost',
    );
  }

  // Both read before anything is written: a bad photo records no deal.
  const photos = [
    { kind: 'PAYMENT' as const, base64: input.proof },
    { kind: 'BENEFICIARY' as const, base64: input.beneficiary },
  ].flatMap(({ kind, base64 }) => (base64 ? [{ kind, image: readProof_(base64) }] : []));

  // Paid by transfer: the money landed on the office's account, not in the till.
  const intakeChannel = input.intakeChannel?.trim() || null;
  if (intakeChannel && !(await transferChannels(db)).includes(intakeChannel)) {
    throw errors.precondition(
      `${intakeChannel} is not an account the counter offers`,
      'errors.transferChannelUnknown',
      { channel: intakeChannel },
    );
  }
  // Part in other money: what it comes to in the remittance's, worked out before anything is written.
  const fee = input.second?.fee ? await feePart(input.second, input.currency, db) : null;
  const second = input.second && !fee ? await secondPart(input.second, input.currency, input.collected, db) : null;
  // Transferred rather than handed over: into one of the counter's accounts.
  const secondChannel = input.second?.channel?.trim() || null;
  if (secondChannel && !(await transferChannels(db)).includes(secondChannel)) {
    throw errors.precondition(`${secondChannel} is not an account the counter offers`, 'errors.transferChannelUnknown', {
      channel: secondChannel,
    });
  }

  const split = intakeChannel && input.intakeTransfer != null;
  const intake = split
    ? intakeShares(input.collected, input.intakeTransfer!)
    : intakeChannel
      ? { cash: 0n, broker: input.collected }
      : undefined;
  if (split && !intake) {
    throw errors.precondition(
      'The part paid by transfer must be above nothing and below the whole sum',
      'errors.intakeSplitInvalid',
    );
  }
  // The other money came in notes: only what is left of the sum can have come by transfer.
  if (second && intake && intake.broker > input.collected - second.converted) {
    throw errors.precondition('The part paid by transfer is more than what is left after the other money', 'errors.secondCurrencyTransfer');
  }

  /*
   * One transaction, so the deal and its photo are visible together. The bot is
   * told of the deal as it is written and waits for it to commit, so by the time
   * it can read the deal it can read the photo as well.
   */
  return withTransaction(async (tx) => {
    const posted = await transactions.record(
      {
        type: input.paypal ? 'PAYPAL_OUT' : 'REMITTANCE_OUT',
        branchId: input.branchId,
        customerId: input.customerId ?? null,
        // Same currency on both sides. What the customer paid, and what the
        // correspondent is owed; the difference is the margin.
        fromCurrency: input.currency,
        fromAmount: input.collected,
        toCurrency: input.currency,
        toAmount: cost,
        pricePending,
        deliveredAmount: delivered,
        deliveredUnit: delivered ? input.deliveredUnit?.trim() || null : null,
        intake: intake ?? undefined,
        intakeChannel,
        rate: 100000000n,
        profitAmount: input.collected - cost,
        counterpartyName: input.counterpartyName ?? null,
        counterpartyPhone: input.counterpartyPhone ?? null,
        notes: [input.destination.trim(), input.notes?.trim()].filter(Boolean).join(' — '),
      },
      actor,
      tx,
    );
    if (second) {
      // The other money, bought by the office for the remittance's: its own deal, kept from the group.
      const exchange = await transactions.record(
        {
          type: 'EXCHANGE',
          branchId: input.branchId,
          customerId: input.customerId ?? null,
          fromCurrency: second.currency,
          fromAmount: second.amount,
          // In notes to the till, or by transfer to the account named.
          intake: secondChannel ? { cash: 0n, broker: second.amount } : undefined,
          intakeChannel: secondChannel,
          toCurrency: input.currency,
          toAmount: second.converted,
          rate: second.rate,
          rateId: second.rateId,
          profitAmount: second.profit,
          counterpartyName: input.counterpartyName ?? null,
          counterpartyPhone: input.counterpartyPhone ?? null,
          notes: `دفعة بعملة ثانية للحوالة ${posted.reference}`,
        },
        actor,
        tx,
        { unannounced: true },
      );
      await tx.transaction.update({ where: { id: exchange.id }, data: { pairedId: posted.id } });
      await tx.transaction.update({ where: { id: posted.id }, data: { pairedId: exchange.id } });
    }
    if (fee) {
      // The commission in other money: taken whole, for nothing back, kept from the group as well.
      const commission = await transactions.record(
        {
          type: 'EXCHANGE',
          branchId: input.branchId,
          customerId: input.customerId ?? null,
          fromCurrency: fee.currency,
          fromAmount: fee.amount,
          intake: secondChannel ? { cash: 0n, broker: fee.amount } : undefined,
          intakeChannel: secondChannel,
          toCurrency: fee.currency,
          toAmount: 0n,
          rate: 100000000n,
          profitAmount: fee.amount,
          counterpartyName: input.counterpartyName ?? null,
          counterpartyPhone: input.counterpartyPhone ?? null,
          notes: `عمولة بعملة ثانية للحوالة ${posted.reference}`,
        },
        actor,
        tx,
        { unannounced: true, commission: true },
      );
      await tx.transaction.update({ where: { id: commission.id }, data: { pairedId: posted.id } });
      await tx.transaction.update({ where: { id: posted.id }, data: { pairedId: commission.id } });
    }
    for (const { kind, image } of photos) {
      await tx.transactionProof.create({
        data: {
          transactionId: posted.id,
          kind,
          mimeType: image.mimeType,
          size: image.bytes.length,
          data: new Uint8Array(image.bytes),
          createdById: actor.id,
        },
      });
    }
    return posted;
  }, db);
}

/** A remittance's commission taken in other money: which, and how much, as typed. */
async function feePart(part: { currency: string; amount: bigint }, into: string, db: DbClient) {
  const currency = part.currency.trim().toUpperCase();
  if (currency === into) {
    throw errors.precondition('The other money is the remittance’s own', 'errors.sameCurrencyPair');
  }
  if (part.amount <= 0n) {
    throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  }
  const known = await db.currency.findFirst({ where: { code: currency, isActive: true, kind: 'FIAT' }, select: { code: true } });
  if (!known) {
    throw errors.precondition(`${currency} is not a currency the counter takes`, 'errors.currencyNotAllowed', { currency });
  }
  return { currency, amount: part.amount };
}

/**
 * The part of a remittance handed over in other money, priced: what it comes to
 * in the remittance's money, the rate the exchange records, and what the office
 * kept on it against the board's middle price.
 */
async function secondPart(
  part: { currency: string; amount: bigint; own: bigint },
  into: string,
  collected: bigint,
  db: DbClient,
) {
  const currency = part.currency.trim().toUpperCase();
  if (currency === into) {
    throw errors.precondition('The other money is the remittance’s own', 'errors.sameCurrencyPair');
  }
  if (part.amount <= 0n || part.own < 0n) {
    throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  }
  // What the other money stands for: the sum, less what came in the remittance's own.
  const converted = collected - part.own;
  if (converted <= 0n) {
    throw errors.precondition('The remittance’s own money already covers the whole sum', 'errors.secondCurrencyNothingLeft');
  }
  const [known, target, rates] = await Promise.all([
    db.currency.findFirst({ where: { code: currency, isActive: true, kind: 'FIAT' }, select: { code: true } }),
    db.currency.findUnique({ where: { code: into }, select: { decimals: true } }),
    listActiveRates(db),
  ]);
  if (!known) {
    throw errors.precondition(`${currency} is not a currency the counter takes`, 'errors.currencyNotAllowed', { currency });
  }
  const decimals = target?.decimals ?? 2;
  const pair = pairFor(currency, into, rates.filter((rate) => rate.channel === 'CASH'));
  return {
    currency,
    amount: part.amount,
    converted,
    // One of the other money in the remittance's, as it came out: 1750 ILS for 500 USD is 0.2857.
    rate: divideScaled(converted, part.amount),
    rateId: pair.row && 'id' in pair.row ? (pair.row as { id: string }).id : null,
    profit: exchangeProfit(part.amount, currency, pair, converted, decimals),
  };
}

/**
 * A remittance written down from what the teller types: the notes taken and the
 * correspondent's price, with a free note. Moves the same balances as `send`, so
 * the drawer and the correspondent stay right, but takes no destination and is
 * not announced to the group; it shows in the teller's count.
 */
export async function recordCash(
  input: {
    currency: string;
    branchId: string;
    collected: bigint;
    cost: bigint;
    notes?: string | null;
  },
  actor: Actor,
  db: DbClient = prisma,
) {
  if (input.collected <= 0n || input.cost <= 0n) {
    throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  }
  if (input.cost > input.collected) {
    throw errors.precondition(
      `Charging ${toDecimalString(input.cost, 2)} to collect ${toDecimalString(input.collected, 2)} loses money on the transfer`,
      'errors.remittanceBelowCost',
    );
  }
  return transactions.record(
    {
      type: 'REMITTANCE_OUT',
      branchId: input.branchId,
      customerId: null,
      fromCurrency: input.currency,
      fromAmount: input.collected,
      toCurrency: input.currency,
      toAmount: input.cost,
      rate: 100000000n,
      profitAmount: input.collected - input.cost,
      counterpartyName: null,
      counterpartyPhone: null,
      notes: input.notes?.trim() || null,
    },
    actor,
    db,
    { unannounced: true },
  );
}

/** Remittances sent whose price is still to be written: a teller's own, or all for a manager. */
export async function unpriced(actor: Actor, db: DbClient = prisma) {
  const rows = await db.transaction.findMany({
    where: {
      type: { in: ['REMITTANCE_OUT', 'PAYPAL_OUT'] },
      pricePending: true,
      status: { not: 'REVERSED' },
      ...(actor.permissions.includes('exchange.transaction.viewAll')
        ? {}
        : { createdById: actor.id }),
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: {
      id: true,
      reference: true,
      fromCurrency: true,
      fromAmount: true,
      counterpartyName: true,
      notes: true,
      createdAt: true,
      customer: { select: { fullNameAr: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    currency: row.fromCurrency,
    amountText: formatFigure(row.fromAmount),
    who: row.customer?.fullNameAr || row.counterpartyName || row.notes,
    createdAt: row.createdAt,
  }));
}

/**
 * The correspondent's price, written after the fact. Once only: a price that
 * turns out wrong is put right as any posted figure is, by reversing the deal.
 *
 * The correspondent gets back what they were held at beyond the price, and the
 * deal takes its profit. That profit counts on the day the deal was recorded.
 */
export async function addPrice(id: string, cost: bigint, actor: Actor, db: DbClient = prisma) {
  // Reading it this way also refuses a deal this person may not see.
  await transactions.getById(id, actor, db);
  return withTransaction(async (tx) => {
    const deal = await tx.transaction.findUnique({ where: { id } });
    if (!deal) throw errors.notFound('Transaction', id);
    if (!deal.pricePending || !isSentRemittance(deal.type) || deal.status === 'REVERSED') {
      throw errors.conflict('This remittance already has its price', 'errors.remittanceHasPrice');
    }
    if (cost <= 0n) {
      throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
    }
    if (cost > deal.fromAmount) {
      throw errors.precondition(
        `Charging ${toDecimalString(cost, 2)} to collect ${toDecimalString(deal.fromAmount, 2)} loses money on the transfer`,
        'errors.remittanceBelowCost',
      );
    }

    const day = await requireOpenDay(deal.branchId, new Date(), tx, actor);
    const margin = deal.fromAmount - cost;
    await tx.transaction.update({
      where: { id },
      data: { toAmount: cost, profitAmount: margin, pricePending: false },
    });
    if (margin > 0n) {
      await drawers.move(
        [
          {
            currency: deal.toCurrency,
            // Whichever held it: the correspondent, or the PayPal account.
            kind: deal.type === 'PAYPAL_OUT' ? 'PAYPAL' : 'CORRESPONDENT',
            direction: 'IN',
            amount: margin,
            reason: 'TRANSACTION',
            transactionId: id,
            businessDayId: day.id,
          },
        ],
        actor,
        tx,
      );
    }
    const figure = `${toDecimalString(cost, 2)} ${deal.toCurrency}`;
    await audit.record(
      {
        action: 'UPDATE',
        module: 'exchange',
        entityType: 'Transaction',
        entityId: id,
        summaryEn: `Added the correspondent's price to ${deal.reference}: ${figure}`,
        summaryAr: `إضافة تسعيرة المراسل إلى ${deal.reference}: ${figure}`,
        actor,
      },
      tx,
    );
    return { id };
  }, db);
}

/** The photo, or the words for why it cannot be kept. */
function readProof_(base64: string) {
  const image = readProofImage(base64);
  if (typeof image === 'string') {
    throw errors.precondition('That photo cannot be kept', image);
  }
  return image;
}

/** Which deals take which photos afterwards, and who may add them. */
const PHOTOS_BY_TYPE: Record<string, { kinds: ProofKind[]; permission: string }> = {
  REMITTANCE_OUT: { kinds: ['PAYMENT', 'BENEFICIARY'], permission: 'exchange.remittance.use' },
  REMITTANCE_IN: { kinds: ['NOTICE'], permission: 'exchange.remittance.use' },
  PAYPAL_OUT: { kinds: ['PAYMENT', 'BENEFICIARY'], permission: 'exchange.remittance.use' },
  PAYPAL_IN: { kinds: ['NOTICE'], permission: 'exchange.remittance.use' },
  USDT_SALE: { kinds: ['PAYMENT', 'ADDRESS'], permission: 'usdt.withdrawal.use' },
};

const PHOTO_SUMMARIES: Record<ProofKind, { en: string; ar: string }> = {
  PAYMENT: { en: 'payment', ar: 'دليل الدفع' },
  BENEFICIARY: { en: 'beneficiary', ar: 'بيانات المستفيد' },
  ADDRESS: { en: 'address', ar: 'عنوان التحويل' },
  NOTICE: { en: 'transfer notice', ar: 'إشعار التحويل' },
  TRANSFER: { en: 'bank transfer receipt', ar: 'إيصال التحويل البنكي' },
};

/**
 * A photo added once the remittance is already recorded: the customer's proof
 * often arrives after they have paid. Only for someone who can read the deal.
 */
export async function addProof(
  transactionId: string,
  base64: string,
  actor: Actor,
  kind: ProofKind = 'PAYMENT',
) {
  const deal = await transactions.getById(transactionId, actor);
  const takes = PHOTOS_BY_TYPE[deal.type];
  if (!takes || !takes.kinds.includes(kind) || deal.status === 'REVERSED') {
    throw errors.precondition(
      'Only a remittance or a USDT sale that stands takes a photo',
      'errors.proofNotHere',
    );
  }
  if (!actor.permissions.includes(takes.permission)) throw errors.forbidden(takes.permission);
  const image = readProof_(base64);
  const held = await prisma.transactionProof.count({ where: { transactionId } });
  if (held >= MAX_PROOFS) {
    throw errors.precondition(`A deal holds ${MAX_PROOFS} photos`, 'errors.proofTooMany', {
      maximum: String(MAX_PROOFS),
    });
  }
  const proof = await prisma.transactionProof.create({
    data: {
      transactionId,
      kind,
      mimeType: image.mimeType,
      size: image.bytes.length,
      data: new Uint8Array(image.bytes),
      createdById: actor.id,
    },
    select: { id: true },
  });
  await audit.record({
    action: 'UPDATE',
    module: 'exchange',
    entityType: 'Transaction',
    entityId: transactionId,
    summaryEn: `Attached a ${PHOTO_SUMMARIES[kind].en} photo to ${deal.reference}`,
    summaryAr: `إرفاق صورة ${PHOTO_SUMMARIES[kind].ar} بالعملية ${deal.reference}`,
    actor,
  });
  emitAsync('transaction.proofAdded', { transactionId, proofId: proof.id });
  return { id: proof.id };
}

/** The photos a deal carries, without their bytes. */
export function listProofs(transactionId: string, db: DbClient = prisma) {
  return db.transactionProof.findMany({
    where: { transactionId },
    orderBy: { createdAt: 'asc' },
    select: { id: true, kind: true, createdAt: true },
  });
}

/** One photo, to someone who can read the deal it belongs to. */
export async function readProof(transactionId: string, proofId: string, actor: Actor) {
  await transactions.getById(transactionId, actor);
  const proof = await prisma.transactionProof.findFirst({
    where: { id: proofId, transactionId },
    select: { mimeType: true, data: true },
  });
  if (!proof) throw errors.notFound('Proof', proofId);
  return proof;
}

/**
 * What the office kept on dollars paid out in other money, in that money: the
 * dollars at the board's middle rate, less what was handed over. Nothing when the
 * board has no rate for the pair, rather than a figure made up.
 */
async function convertedProfit(
  from: string,
  to: string,
  credited: bigint,
  paid: bigint,
  db: DbClient,
): Promise<bigint> {
  try {
    const quoted = await quoteExchange(from, to, credited, 'CASH', db);
    return quoted.toAmount + quoted.profit - paid;
  } catch {
    return 0n;
  }
}

/**
 * A remittance arriving: the correspondent owes, the branch pays the customer.
 *
 * The mirror of sending. The correspondent balance rises by what they credit,
 * cash falls by what is handed over, and the branch keeps the difference.
 */
export async function receive(input: ReceiveInput, actor: Actor, db: DbClient = prisma) {
  await check(input, [input.paid, input.credited], db);

  // Paid out in other money: PayPal only, and the profit is read off the board.
  const payCurrency = input.payCurrency?.trim().toUpperCase() || input.currency;
  const converted = payCurrency !== input.currency;
  if (converted && !input.paypal && !input.convert) {
    throw errors.precondition(
      'A remittance settles in one currency on both sides',
      'errors.remittanceCurrencyMismatch',
    );
  }
  if (converted && !(await db.currency.findFirst({ where: { code: payCurrency, isActive: true } }))) {
    throw errors.notFound('Currency', payCurrency);
  }

  if (!converted && input.paid > input.credited) {
    throw errors.precondition(
      `Paying ${toDecimalString(input.paid, 2)} against a credit of ${toDecimalString(input.credited, 2)} loses money on the transfer`,
      'errors.remittanceBelowCost',
    );
  }

  // Paid by transfer, all of it or a part: to somewhere the counter offers.
  const bank = input.payoutBank && input.payoutBank > 0n ? input.payoutBank : 0n;
  if (bank > input.paid) {
    throw errors.precondition(
      'The transfer is more than what is paid out',
      'errors.payoutDoesNotBalance',
    );
  }
  const channel = bank > 0n ? input.payoutChannel?.trim() || '' : null;
  if (channel !== null) {
    if (!channel) {
      throw errors.precondition('Say where the transfer is going', 'errors.transferChannelRequired');
    }
    if (!(await transferChannels(db)).includes(channel)) {
      throw errors.precondition(
        `${channel} is not a destination the counter offers`,
        'errors.transferChannelUnknown',
        { channel },
      );
    }
  }

  // Read before anything is written: a bad photo records no deal.
  const notice = input.notice ? readProof_(input.notice) : null;
  const sent = input.sentAmount && input.sentAmount > 0n ? input.sentAmount : null;

  // One transaction, so the deal and its notice are seen together.
  return withTransaction(async (tx) => {
    const posted = await transactions.record(
      {
        type: input.paypal ? 'PAYPAL_IN' : 'REMITTANCE_IN',
        branchId: input.branchId,
        customerId: input.customerId ?? null,
        fromCurrency: input.currency,
        fromAmount: input.credited,
        toCurrency: payCurrency,
        toAmount: input.paid,
        // What was paid for each dollar, when it was paid in other money.
        rate: converted ? (input.paid * 100000000n) / input.credited : 100000000n,
        profitAmount: converted
          ? await convertedProfit(input.currency, payCurrency, input.credited, input.paid, db)
          : input.credited - input.paid,
        payout: { cash: input.paid - bank, bank },
        payoutChannel: channel,
        payoutAccount: bank > 0n ? input.payoutAccount?.trim() || null : null,
        // What the sender paid abroad, shown beside what is paid out here.
        deliveredAmount: sent,
        deliveredUnit: sent ? input.sentUnit?.trim() || null : null,
        recipientName: input.recipientName ?? null,
        recipientPhone: input.recipientPhone ?? null,
        recipientIdNumber: input.recipientIdNumber ?? null,
        counterpartyName: input.counterpartyName ?? null,
        counterpartyPhone: input.counterpartyPhone ?? null,
        notes: [input.destination.trim(), input.notes?.trim()].filter(Boolean).join(' — '),
      },
      actor,
      tx,
    );
    if (notice) {
      await tx.transactionProof.create({
        data: {
          transactionId: posted.id,
          kind: 'NOTICE',
          mimeType: notice.mimeType,
          size: notice.bytes.length,
          data: new Uint8Array(notice.bytes),
          createdById: actor.id,
        },
      });
    }
    return posted;
  }, db);
}
