import { z } from 'zod';
import { route } from '@/core/http/route';
import { mergeTransfers, unmerge } from '@/modules/bank/bank-merge.service';

const DESK = ['bank.execute', 'exchange.transfer.confirm'];

const bodySchema = z.discriminatedUnion('action', [
  /** Two or more waiting transfers sent as one: where it goes, and those it carries. */
  z.object({
    action: z.literal('merge'),
    lines: z
      .array(z.object({ kind: z.enum(['deal', 'request']), id: z.string().min(1).max(40) }))
      .min(2)
      .max(20),
    account: z.string().trim().min(1).max(60),
    name: z.string().trim().max(120).nullish(),
    channel: z.string().trim().max(80).nullish(),
  }),
  /** Taken apart while it waits: each transfer waits on its own again. */
  z.object({ action: z.literal('unmerge'), id: z.string().min(1).max(40) }),
]);

/** Waiting transfers merged into one on the bank desk, or a merge taken apart. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: DESK,
  bodySchema,
  handler: async ({ body, actor, session }) => {
    const who = { ...actor, name: session.user.fullNameAr || actor.name };
    return body.action === 'merge'
      ? mergeTransfers({ lines: body.lines, account: body.account, name: body.name ?? null, channel: body.channel ?? null }, who)
      : unmerge(body.id, who);
  },
});
