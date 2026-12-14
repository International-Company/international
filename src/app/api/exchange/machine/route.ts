import { z } from 'zod';
import { route } from '@/core/http/route';
import { errors } from '@/core/errors/app-error';
import { parseMoney } from '@/core/money/money';
import * as machine from '@/modules/exchange/machine.service';
import { recordExchangeWithChange } from '@/modules/exchange/wallet-ops.service';

const querySchema = z.object({
  from: z.string().min(2).max(8),
  to: z.string().min(2).max(8),
  /** Exactly one of these — whichever side of the counter named a figure. */
  pay: z.string().optional(),
  receive: z.string().optional(),
  /** Which channel a reverse-priced amount is sized against. */
  through: z.enum(['CASH', 'BROKER']).optional(),
  /** A special price the teller holds: the figure shown is the one it records at. */
  exception: z.string().min(1).max(40).optional(),
});

/**
 * Live pricing for the machine keypad, including whether the drawer can pay.
 *
 * Advisory, like every quote in this system: `record` prices again from the
 * board. What it adds over the generic quote endpoint is the reverse direction
 * and the availability check, so the teller never reads out a figure the branch
 * cannot honour.
 */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: ['exchange.machine.use'],
  querySchema,
  handler: async ({ query, actor }) => {
    if (!actor.branchId) throw errors.precondition('No branch is assigned', 'errors.noBranch');
    if ((query.pay === undefined) === (query.receive === undefined)) {
      throw errors.validation([
        { path: 'amount', message: 'Give either the amount paid or the amount received' },
      ]);
    }

    const priced = await machine.quote({
      actorId: actor.id,
      fromCurrency: query.from.toUpperCase(),
      toCurrency: query.to.toUpperCase(),
      fromAmount: query.pay !== undefined ? parseMoney(query.pay) : undefined,
      toAmount: query.receive !== undefined ? parseMoney(query.receive) : undefined,
      reverseThrough: query.through,
      branchId: actor.branchId,
      priceExceptionId: query.exception ?? null,
    });

    // The spread is stripped for anyone without the financial permission — the
    // teller quotes the customer, the manager watches the margin.
    const seesMargin = actor.permissions.includes('exchange.margin.view');
    const side = (leg: (typeof priced)['cash']) =>
      leg && {
        fromAmount: leg.fromAmount,
        toAmount: leg.toAmount,
        rate: leg.rate,
        profit: seesMargin ? leg.profit : null,
      };

    return {
      fromCurrency: priced.fromCurrency,
      toCurrency: priced.toCurrency,
      cash: side(priced.cash),
      broker: side(priced.broker),
      availableCash: priced.availableCash,
      availableBroker: priced.availableBroker,
      overdraw: priced.overdraw,
      requiresCustomer: priced.requiresCustomer,
      overLimit: priced.overLimit,
    };
  },
});

const bodySchema = z.object({
  from: z.string().min(2).max(8),
  to: z.string().min(2).max(8),
  /** How the payout leaves the branch, and therefore which price applies. */
  mode: z.enum(['CASH', 'BROKER', 'SPLIT']).default('CASH'),
  pay: z.string().optional(),
  receive: z.string().optional(),
  /**
   * For a split: how much the customer wants transferred, in the currency they
   * take away. It is the figure that lands on their statement, so it is exact;
   * the till counts out whatever the rest of their money buys.
   */
  brokerPayout: z.string().optional(),
  /** Which of the broker's accounts the transfer is instructed to. */
  payoutChannel: z.string().max(80).nullish(),
  /** The customer paid by transfer, into this account. Priced at the bank rate, paid in cash. */
  intakeChannel: z.string().max(80).nullish(),
  /** Paid both ways: how much of `pay` came by transfer; the rest was notes. */
  intakeTransfer: z.string().optional(),
  /** Paid both ways: the board whose rate the teller set for the whole deal. */
  bothWaysPrice: z.enum(['CASH', 'BROKER']).nullish(),
  /**
   * An approval to break the board. The id and nothing else — the price lives
   * on the approval, and the server reads it from there.
   */
  priceExceptionId: z.string().nullish(),
  customerId: z.string().nullish(),
  counterpartyName: z.string().max(200).nullish(),
  counterpartyPhone: z.string().max(40).nullish(),
  notes: z.string().max(1000).nullish(),
  /** Drawn from the withdrawal machine: the photo of the withdrawal, already shrunk (base64). */
  atmPhoto: z.string().min(1).max(6_000_000).nullish(),
  /** They handed over more than the deal takes, and the rest goes to their wallet. */
  changeToWallet: z
    .object({
      handedOver: z.string(),
      channel: z.string().min(1).max(80),
      account: z.string().min(1).max(60),
      /** A transfer they asked for, for the bank desk to carry out — not change sent while they wait. */
      toBankDesk: z.boolean().optional(),
    })
    .nullish(),
});

/** Prices and posts in one press. */
export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['exchange.machine.use', 'exchange.transaction.create'],
  bodySchema,
  handler: async ({ body, actor }) => {
    if (!actor.branchId) throw errors.precondition('No branch is assigned', 'errors.noBranch');

    const input = {
      fromCurrency: body.from.toUpperCase(),
      toCurrency: body.to.toUpperCase(),
      mode: body.mode,
      fromAmount: body.pay !== undefined ? parseMoney(body.pay) : undefined,
      toAmount: body.receive !== undefined ? parseMoney(body.receive) : undefined,
      brokerPayout: body.brokerPayout !== undefined ? parseMoney(body.brokerPayout) : undefined,
      payoutChannel: body.payoutChannel ?? null,
      intakeChannel: body.intakeChannel ?? null,
      intakeTransfer:
        body.intakeTransfer !== undefined ? parseMoney(body.intakeTransfer) : undefined,
      bothWaysPrice: body.bothWaysPrice ?? null,
      priceExceptionId: body.priceExceptionId ?? null,
      branchId: actor.branchId,
      customerId: body.customerId ?? null,
      counterpartyName: body.counterpartyName ?? null,
      counterpartyPhone: body.counterpartyPhone ?? null,
      notes: body.notes ?? null,
      atmPhoto: body.atmPhoto ?? null,
    };
    // The change to a wallet is for notes handed over; a machine withdrawal is exchanged whole.
    if (body.atmPhoto && body.changeToWallet) {
      throw errors.precondition('A machine withdrawal is exchanged whole', 'errors.atmNoChange');
    }

    return body.changeToWallet
      ? recordExchangeWithChange(
          input,
          { ...body.changeToWallet, handedOver: parseMoney(body.changeToWallet.handedOver) },
          actor,
        )
      : machine.record(input, actor);
  },
});
