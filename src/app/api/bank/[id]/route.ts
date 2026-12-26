import { z } from 'zod';
import { route } from '@/core/http/route';
import { deskDetail, markSent } from '@/modules/bank/bank.service';
import { assertNotMerged } from '@/modules/bank/bank-merge.service';
import { editDeskDeal } from '@/modules/bank/bank-edit.service';
import { noticesOf } from '@/modules/usdt/arrival-notice.service';

const paramsSchema = z.object({ id: z.string().min(1) });

/** One transfer in full: the deal behind it, and the photos it carries. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  paramsSchema,
  handler: async ({ params, actor }) => {
    const { type, ...detail } = await deskDetail(params.id, actor);
    return { ...detail, notices: await noticesOf({ id: detail.id, type, notes: detail.notes, createdAt: detail.at }) };
  },
});

/** The bank's receipt for it, shrunk by the screen, as base64; optional. */
const bodySchema = z.object({ receipt: z.string().max(6_000_000).nullish() });

/** A transfer sent from the bank's app: the deal stops waiting. */
export const POST = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor }) => {
    await assertNotMerged('deal', params.id);
    return markSent(params.id, body.receipt ?? null, actor);
  },
});

const editSchema = z.object({
  account: z.string().trim().min(1).max(60),
  name: z.string().trim().max(120).nullish(),
  channel: z.string().trim().max(80).nullish(),
});

/** A waiting transfer's name, number or bank put right from the desk; WhatsApp told. */
export const PATCH = route<z.infer<typeof editSchema>, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  paramsSchema,
  bodySchema: editSchema,
  handler: async ({ params, body, actor, session }) =>
    editDeskDeal(
      params.id,
      { account: body.account, name: body.name ?? null, channel: body.channel ?? null },
      { ...actor, name: session.user.fullNameAr || actor.name },
    ),
});
