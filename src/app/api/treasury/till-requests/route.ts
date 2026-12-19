import { z } from 'zod';
import { route } from '@/core/http/route';
import { parseMoney } from '@/core/money/money';
import * as requests from '@/modules/treasury/till-request.service';

/** A teller's count of their own till: theirs to send and follow, a counter's to see waiting. */

const querySchema = z.object({ waiting: z.literal('1').optional(), count: z.literal('1').optional() });

export const GET = route<unknown, z.infer<typeof querySchema>>({
  querySchema,
  handler: async ({ query, actor }) =>
    query.count ? requests.waitingCount(actor) : query.waiting ? requests.waiting(actor) : requests.mine(actor),
});

const bodySchema = z.object({
  lines: z.array(z.object({ currency: z.string().min(2).max(8), counted: z.string().max(40) })).min(1).max(30),
  note: z.string().max(400).nullish(),
});

export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: ['exchange.machine.use', 'exchange.transaction.create'],
  bodySchema,
  handler: async ({ body, actor, session }) =>
    requests.submit(
      body.lines.map((line) => ({ currency: line.currency, counted: parseMoney(line.counted) })),
      body.note ?? null,
      { ...actor, name: session.user.fullNameAr || actor.name },
    ),
});
