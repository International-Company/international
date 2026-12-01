import { z } from 'zod';
import { route } from '@/core/http/route';
import { setRule, watchBoard } from '@/modules/bank/group-watch.service';

const DESK = ['bank.execute', 'exchange.transfer.confirm'];

/** Each executing group: what it holds now and for how long, and its day. */
export const GET = route({
  anyPermission: DESK,
  handler: async ({ actor }) => watchBoard(actor),
});

const minutes = z.number().int().min(1).max(1440).nullable();
const bodySchema = z.object({
  groupId: z.string().min(1).max(120),
  rule: z.object({ askAfter: minutes, alertAfter: minutes, replyInGroup: z.boolean(), paused: z.boolean() }),
});

/** A group's watcher set: when to ask, when to tell, whether to answer refusals there. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: DESK,
  bodySchema,
  handler: async ({ body, actor }) => setRule(body.groupId, body.rule, actor),
});
