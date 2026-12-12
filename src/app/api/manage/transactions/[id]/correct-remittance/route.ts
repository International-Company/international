import { z } from 'zod';
import { route } from '@/core/http/route';
import { parseMoney } from '@/core/money/money';
import { correctRemittance, remittanceFacts } from '@/modules/exchange/remittance-correction.service';

const paramsSchema = z.object({ id: z.string().min(1) });

/** What the remittance correction form needs: its figures, how it was paid, the accounts. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['exchange.transaction.reverse'],
  paramsSchema,
  handler: async ({ params }) => remittanceFacts(params.id),
});

const bodySchema = z.object({
  fromAmount: z.string().min(1).max(40),
  toAmount: z.string().max(40).nullish(),
  /** Sent only: the currency the customer really paid in. */
  currency: z.string().min(3).max(8).nullish(),
  payout: z
    .object({
      bank: z.string().max(40),
      channel: z.string().max(80).nullish(),
      account: z.string().max(120).nullish(),
    })
    .nullish(),
});

/** The remittance put right: reversed and recorded again at the new figures, as one. */
export const POST = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['exchange.transaction.reverse'],
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor }) =>
    correctRemittance(
      params.id,
      {
        fromAmount: parseMoney(body.fromAmount),
        toAmount: body.toAmount ? parseMoney(body.toAmount) : null,
        currency: body.currency ?? null,
        payout: body.payout
          ? {
              bank: body.payout.bank.trim() ? parseMoney(body.payout.bank) : 0n,
              channel: body.payout.channel ?? null,
              account: body.payout.account ?? null,
            }
          : undefined,
      },
      actor,
    ),
});
