import { z } from 'zod';
import { route } from '@/core/http/route';
import { dayOpenings } from '@/modules/treasury/openings.service';

const querySchema = z.object({
  /** The counter's local day, and the moments it runs between. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  from: z.string().datetime(),
  to: z.string().datetime(),
});

/** The tellers' opening boxes for a day, for whoever counts them. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: ['treasury.handover.manage'],
  querySchema,
  handler: async ({ query, actor }) =>
    dayOpenings({ day: query.day, from: new Date(query.from), to: new Date(query.to) }, actor),
});
