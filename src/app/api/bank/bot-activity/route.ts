import { z } from 'zod';
import { route } from '@/core/http/route';
import { ACTIVITY_SHOWS, botActivity } from '@/modules/bank/bot-activity.service';

const querySchema = z.object({
  show: z.enum(ACTIVITY_SHOWS).default('all'),
  /** A day, "2026-12-07"; today when none. */
  day: z.string().max(10).optional(),
  group: z.string().max(120).optional(),
});

/** What the bot did in the groups on a day. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  querySchema,
  handler: async ({ query, actor }) => botActivity(actor, { show: query.show, day: query.day ?? null, group: query.group ?? null }),
});
