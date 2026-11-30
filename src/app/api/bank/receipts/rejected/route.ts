import { z } from 'zod';
import { route } from '@/core/http/route';
import { errors } from '@/core/errors/app-error';
import { decideRejected, rejectedFor } from '@/modules/bank/group-marks.service';

const DESK = ['bank.execute', 'exchange.transfer.confirm'];
const which = z.object({ kind: z.enum(['deal', 'request', 'tiktok']), id: z.string().min(1).max(40) });

/** The photos answering a transfer that were not taken as its receipt, with why. */
export const GET = route<unknown, z.infer<typeof which>>({
  anyPermission: DESK,
  querySchema: which,
  handler: async ({ query }) => rejectedFor(query.kind, query.id),
});

const bodySchema = z.object({ id: z.string().min(1).max(40), action: z.enum(['ACCEPT', 'DISMISS']) });

/** A person looked at one: taken as the receipt after all, or put aside. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: DESK,
  bodySchema,
  handler: async ({ body, actor }) => {
    const done = await decideRejected(body.id, body.action, actor);
    if (!done.ok) throw errors.conflict('That photo is no longer waiting', 'bankDesk.rejected.gone');
    return done;
  },
});
