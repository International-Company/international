import { z } from 'zod';
import { route } from '@/core/http/route';
import { parseMoney } from '@/core/money/money';
import { edit, editFacts, MAX_NAME, remove } from '@/modules/tiktok/tiktok.service';

const paramsSchema = z.object({ id: z.string().min(1) });

export const DELETE = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['exchange.remittance.use'],
  paramsSchema,
  handler: async ({ params, actor }) => remove(params.id, actor),
});

/** What the edit form starts from. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['exchange.transaction.reverse'],
  paramsSchema,
  handler: async ({ params, actor }) => editFacts(params.id, actor),
});

const bodySchema = z.object({
  amount: z.string().max(30),
  rate: z.string().max(30),
  account: z.string().max(60),
  beneficiaryName: z.string().max(MAX_NAME),
  channel: z.string().max(80),
  egpAmount: z.string().max(30).nullish(),
  payVia: z.enum(['TRANSFER', 'CASH', 'SPLIT']),
  transferPart: z.string().max(30).nullish(),
  recipient: z.string().max(60).nullish(),
});

/** A withdrawal's details put right in place, by the manager. */
export const PATCH = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['exchange.transaction.reverse'],
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor }) =>
    edit(
      params.id,
      {
        amount: parseMoney(body.amount),
        rate: parseMoney(body.rate),
        account: body.account,
        beneficiaryName: body.beneficiaryName,
        channel: body.channel,
        egpAmount: body.egpAmount?.trim() ? parseMoney(body.egpAmount) : null,
        payVia: body.payVia,
        transferPart: body.transferPart?.trim() ? parseMoney(body.transferPart) : null,
        recipient: body.recipient ?? null,
      },
      actor,
    ),
});
