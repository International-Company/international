import { z } from 'zod';
import { route } from '@/core/http/route';
import { errors } from '@/core/errors/app-error';
import { parseMoney } from '@/core/money/money';
import * as sales from '@/modules/usdt/sale.service';

const bodySchema = z.object({
  currency: z.string().min(2).max(8),
  /** The coins sold, or what was received for them: whichever the teller typed. */
  usdt: z.string().nullish(),
  received: z.string().nullish(),
  /** What the customer paid per coin; for dollars, the percentage kept instead. */
  price: z.string().nullish(),
  percent: z.string().nullish(),
  mode: z.enum(sales.SALE_MODES).default('CASH'),
  intakeChannel: z.string().max(80).nullish(),
  /** Paid both ways: what came by transfer. */
  intakeTransfer: z.string().nullish(),
  customerId: z.string().nullish(),
  counterpartyName: z.string().max(200).nullish(),
  counterpartyPhone: z.string().max(40).nullish(),
  notes: z.string().max(1000).nullish(),
  /** Photos shrunk by the screen, as base64. The service checks what they are. */
  transferPhoto: z.string().max(6_000_000).nullish(),
  addressPhoto: z.string().max(6_000_000).nullish(),
  address: z.string().max(300).nullish(),
  /**
   * Paid in a second currency as well: what came in, at its price (or, for
   * dollars, the percentage), and how it was paid. Written as a second sale.
   */
  second: z
    .object({
      currency: z.string().min(2).max(8),
      received: z.string().min(1),
      price: z.string().nullish(),
      percent: z.string().nullish(),
      mode: z.enum(sales.SALE_MODES).default('CASH'),
      intakeChannel: z.string().max(80).nullish(),
      intakeTransfer: z.string().nullish(),
      transferPhoto: z.string().max(6_000_000).nullish(),
    })
    .nullish(),
});

/** A USDT sale the teller made and sent himself — recorded, nothing sent. */
export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['usdt.withdrawal.use', 'exchange.transaction.create'],
  bodySchema,
  handler: async ({ body, actor }) => {
    if (!actor.branchId) throw errors.precondition('No branch is assigned', 'errors.noBranch');

    const first = {
        payCurrency: body.currency.toUpperCase(),
        usdtAmount: body.usdt ? parseMoney(body.usdt) : null,
        received: body.received ? parseMoney(body.received) : null,
        price: body.price ? parseMoney(body.price) : null,
        percent: body.percent ? parseMoney(body.percent) : null,
        mode: body.mode,
        intakeChannel: body.intakeChannel ?? null,
        intakeTransfer: body.intakeTransfer ? parseMoney(body.intakeTransfer) : null,
        branchId: actor.branchId,
        customerId: body.customerId ?? null,
        counterpartyName: body.counterpartyName ?? null,
        counterpartyPhone: body.counterpartyPhone ?? null,
        notes: body.notes ?? null,
        transferPhoto: body.transferPhoto ?? null,
        addressPhoto: body.addressPhoto ?? null,
        address: body.address ?? null,
      };
    if (!body.second) return sales.recordSale(first, actor);
    // Two currencies: each by what came in of it.
    if (!body.received) throw errors.precondition('Write what came in of each currency', 'errors.amountNotPositive');
    const second = body.second;
    return sales.recordSaleInTwo(
      first,
      {
        ...first,
        payCurrency: second.currency.toUpperCase(),
        usdtAmount: null,
        received: parseMoney(second.received),
        price: second.price ? parseMoney(second.price) : null,
        percent: second.percent ? parseMoney(second.percent) : null,
        mode: second.mode,
        intakeChannel: second.intakeChannel ?? null,
        intakeTransfer: second.intakeTransfer ? parseMoney(second.intakeTransfer) : null,
        transferPhoto: second.transferPhoto ?? null,
        addressPhoto: null,
        notes: body.notes ?? null,
      },
      actor,
    );
  },
});
