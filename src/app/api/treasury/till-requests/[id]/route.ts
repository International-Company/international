import { z } from 'zod';
import { route } from '@/core/http/route';
import { parseMoney } from '@/core/money/money';
import * as requests from '@/modules/treasury/till-request.service';

const paramsSchema = z.object({ id: z.string().min(1) });
const bodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('approve'),
    lines: z
      .array(z.object({ currency: z.string().min(2).max(8), kept: z.string().nullish(), opening: z.string().nullish() }))
      .max(30),
  }),
  z.object({ action: z.literal('return'), note: z.string().max(300).nullish() }),
]);

/** The manager's word on a teller's own count: recorded, or sent back to be counted again. */
export const POST = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['treasury.handover.manage'],
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor, session }) => {
    const by = { ...actor, name: session.user.fullNameAr || actor.name };
    if (body.action === 'return') return requests.giveBack(params.id, body.note ?? null, by);
    return requests.approve(
      params.id,
      body.lines.map((line) => ({
        currency: line.currency,
        kept: line.kept ? parseMoney(line.kept) : null,
        opening: line.opening ? parseMoney(line.opening) : null,
      })),
      by,
    );
  },
});
