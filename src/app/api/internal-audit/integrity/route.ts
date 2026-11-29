import { z } from 'zod';
import { route } from '@/core/http/route';
import { integrity } from '@/modules/internal-audit/integrity.service';
import { SUPERVISE } from '@/modules/internal-audit/review.service';

const querySchema = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

/** Each teller's record over the days asked. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  anyPermission: SUPERVISE,
  querySchema,
  handler: async ({ query, actor }) => integrity(query.days, actor),
});
