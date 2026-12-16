import 'server-only';
import { prisma, withTransaction, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { MONEY_FACTOR, toDecimalString } from '@/core/money/money';
import * as settings from '@/modules/settings/settings.service';
import * as drawers from '@/modules/drawers/drawer.service';
import { cashOwnerFor } from '@/modules/treasury/shift.service';
import { ceilingFor } from '@/modules/users/counter-limit';
import * as transactions from './transaction.service';
import { changeOf } from './intake-split';
import { record as recordMachineDeal, transferChannels, type MachineRecordInput } from './machine.service';
import { readProofImage } from './proof-image';
import type { Actor } from './transaction.service';

/**
 * Cash out of a customer's wallet, and cash into it — the two same-currency
 * services an exchange counter runs beside the conversions.
 *
 * ## The two shapes
 *
 *     cash-out:  customer transfers 1,000 to the office's PalPay
 *                → office hands over 1,000 − fee in notes
 *     top-up:    customer hands over 1,000 + fee in notes, or draws it from the
 *                withdrawal machine
 *                → office transfers 1,000 to the customer's wallet
 *
 * The amount the teller types is always the one that moves through the wallet,
 * because that is the figure on the customer's phone; the fee, which he also
 * types, is what the office keeps, and the notes are whatever is left.
 *
 * ## Where the money goes
 *
 * Through the office's account at the broker on the wallet side and the till
 * on the other, as an exchange paid by transfer does. A top-up is a promise —
 * the transfer has not left yet — so it waits on confirmation like any other.
 * The fee is the whole of the office's income and is recorded as the margin.
 *
 * A top-up paid with a withdrawal from the machine never crosses the counter:
 * the whole of it, fee included, is recorded on the bank and the till is left as
 * it was. The photo of the machine's slip is kept with it.
 */

export const WALLET_OPS = ['CASHOUT', 'TOPUP'] as const;
export type WalletOp = (typeof WALLET_OPS)[number];

/**
 * What comes in, what goes out, and through which balance — the whole of the
 * arithmetic, kept apart so it can be read and tested on its own.
 *
 *     cash-out:  in  = amount        by transfer
 *                out = amount − fee  in notes
 *     top-up:    in  = amount + fee  in notes, or on the bank when drawn from the machine
 *                out = amount        by transfer
 */
export function walletShape(op: WalletOp, amount: bigint, fee: bigint, fromMachine = false) {
  if (op === 'CASHOUT') {
    const out = amount - fee;
    return {
      type: 'WALLET_CASHOUT' as const,
      fromAmount: amount,
      toAmount: out,
      intake: { cash: 0n, broker: amount },
      payout: { cash: out, bank: 0n },
    };
  }
  const paid = amount + fee;
  return {
    type: 'WALLET_TOPUP' as const,
    fromAmount: paid,
    toAmount: amount,
    intake: fromMachine ? { cash: 0n, broker: paid } : { cash: paid, broker: 0n },
    payout: { cash: 0n, bank: amount },
  };
}

export interface WalletOpInput {
  op: WalletOp;
  currency: string;
  /** What moves through the wallet — the figure on the customer's phone. */
  amount: bigint;
  /** What the office keeps. Typed by the teller each time. */
  fee: bigint;
  /** Which of the office's accounts the wallet side goes through. */
  channel: string;
  /** The customer's wallet number. Required for a top-up: it is where the money goes. */
  account?: string | null;
  branchId: string;
  customerId?: string | null;
  counterpartyName?: string | null;
  counterpartyPhone?: string | null;
  notes?: string | null;
  /** A top-up paid with a withdrawal from the machine: the photo of its slip (base64). */
  atmPhoto?: string | null;
}

/** What the bank side of such a top-up is called wherever the account paid into is shown. */
export const MACHINE_CHANNEL = 'سحب من الماكينة';

export async function recordWalletOp(
  input: WalletOpInput,
  actor: Actor,
  db: DbClient = prisma,
  options: { unannounced?: boolean } = {},
) {
  if (!(await settings.getBoolean('machine.enabled', db))) {
    throw errors.precondition('The exchange machine is switched off', 'errors.machineDisabled');
  }

  const currency = await db.currency.findUnique({
    where: { code: input.currency },
    select: { code: true, kind: true, isActive: true },
  });
  if (!currency || !currency.isActive) throw errors.notFound('Currency', input.currency);
  // A wallet here is a bank wallet; coins have their own counter.
  if (currency.kind === 'CRYPTO') {
    throw errors.precondition('Wallet services are for bank currencies', 'errors.walletOpCurrency');
  }

  if (input.amount <= 0n) {
    throw errors.precondition('Amount must be greater than zero', 'errors.amountNotPositive');
  }
  if (input.fee < 0n) {
    throw errors.precondition('A fee cannot be negative', 'errors.walletOpFee');
  }
  // On a cash-out the fee comes out of the money; it cannot be all of it.
  if (input.op === 'CASHOUT' && input.fee >= input.amount) {
    throw errors.precondition('The fee must be less than the amount', 'errors.walletOpFee');
  }

  const channel = input.channel.trim();
  if (!(await transferChannels(db)).includes(channel)) {
    throw errors.precondition(
      `${channel} is not an account the counter offers`,
      'errors.transferChannelUnknown',
      { channel },
    );
  }

  const account = input.account?.trim() || null;
  if (input.op === 'TOPUP' && !account) {
    throw errors.precondition(
      'Say which wallet the money goes to',
      'errors.transferAccountRequired',
    );
  }

  // The teller's ceiling, read against the money he is responsible for.
  const maximum = await ceilingFor(actor.id, await settings.getMoney('machine.maxAmount', db), db);
  if (maximum > 0n && input.amount > maximum) {
    throw errors.precondition(
      `The counter limit is ${toDecimalString(maximum, 2)} ${input.currency}`,
      'errors.machineOverLimit',
      { maximum: toDecimalString(maximum, 2), currency: input.currency },
    );
  }

  const cashOut = input.op === 'CASHOUT';
  // Without its slip there is nothing to check the withdrawal by; on a cash-out there is none.
  const slip = input.atmPhoto ? readProofImage(input.atmPhoto) : null;
  if (typeof slip === 'string') throw errors.precondition('The withdrawal photo cannot be read', slip);
  if (slip && cashOut) {
    throw errors.precondition('A cash-out is not paid from the machine', 'errors.atmNotTransfer');
  }
  const shape = walletShape(input.op, input.amount, input.fee, slip !== null);
  const { fromAmount, toAmount } = shape;

  // The notes have to be there, unless the office lets a drawer run short.
  if (cashOut) {
    const held = await drawers.canPay(
      input.currency,
      toAmount,
      'CASH',
      db,
      await cashOwnerFor(actor.id, db),
    );
    if (!held.ok) {
      throw errors.insufficientFunds(
        input.currency,
        'CASH',
        toDecimalString(held.balance, 2),
        toDecimalString(toAmount, 2),
      );
    }
  }

  const post = (on: DbClient) => transactions.record(
    {
      type: shape.type,
      branchId: input.branchId,
      customerId: input.customerId ?? null,
      fromCurrency: input.currency,
      fromAmount,
      toCurrency: input.currency,
      toAmount,
      intake: shape.intake,
      intakeChannel: cashOut ? channel : slip ? MACHINE_CHANNEL : null,
      payout: shape.payout,
      payoutChannel: cashOut ? null : channel,
      payoutAccount: cashOut ? null : account,
      // One currency on both sides: one for one, and the fee is the margin.
      rate: MONEY_FACTOR,
      profitAmount: input.fee,
      counterpartyName: input.counterpartyName ?? null,
      counterpartyPhone: input.counterpartyPhone ?? null,
      notes: input.notes ?? null,
    },
    actor,
    on,
    options,
  );
  if (!slip) return post(db);

  // The deal and its slip together, or neither: the photo goes to the group with the deal.
  return withTransaction(async (tx) => {
    const posted = await post(tx);
    await tx.transactionProof.create({
      data: {
        transactionId: posted.id,
        kind: 'PAYMENT',
        mimeType: slip.mimeType,
        size: slip.bytes.length,
        data: new Uint8Array(slip.bytes),
        createdById: actor.id,
      },
    });
    return posted;
  }, db);
}

/**
 * An exchange whose change goes to the customer's wallet: they hand over 400, the
 * deal takes 310, and the 90 left is transferred rather than counted back.
 *
 * Two deals, because that is what happened: a sale, and a top-up the bank has to
 * carry out. Written together, so neither stands without the other. The change is
 * worked out from what the deal really took, not from what the screen last showed.
 * The top-up stays out of the group: the teller carries it out with the customer there
 * — unless it was asked for as the transfer part of the payout, which the bank desk sends.
 */
export async function recordExchangeWithChange(
  input: MachineRecordInput,
  change: { handedOver: bigint; channel: string; account: string; toBankDesk?: boolean },
  actor: Actor,
  db: DbClient = prisma,
) {
  return withTransaction(async (tx) => {
    const deal = await recordMachineDeal(input, actor, tx);
    const { fromAmount, fromCurrency } = await tx.transaction.findUniqueOrThrow({
      where: { id: deal.id },
      select: { fromAmount: true, fromCurrency: true },
    });
    const amount = changeOf(change.handedOver, fromAmount);
    if (amount <= 0n) {
      throw errors.precondition(
        'They handed over no more than the deal takes',
        'errors.changeTooLow',
        { needed: toDecimalString(fromAmount, 2), currency: fromCurrency },
      );
    }
    const topUp = await recordWalletOp(
      {
        op: 'TOPUP',
        currency: fromCurrency,
        amount,
        fee: 0n,
        channel: change.channel,
        account: change.account,
        branchId: input.branchId,
        customerId: input.customerId,
        counterpartyName: input.counterpartyName,
        counterpartyPhone: input.counterpartyPhone,
      },
      actor,
      tx,
      { unannounced: !change.toBankDesk },
    );
    return {
      ...deal,
      change: { reference: topUp.reference, amount: toDecimalString(amount, 2), currency: fromCurrency },
    };
  }, db);
}
