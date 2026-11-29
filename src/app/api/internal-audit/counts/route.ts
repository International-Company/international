import { z } from 'zod';
import { route } from '@/core/http/route';
import { list, requestCount } from '@/modules/internal-audit/blind-count.service';
import { SUPERVISE } from '@/modules/internal-audit/review.service';

/** The blind counts asked and done, the latest first. */
export const GET = route({
  anyPermission: SUPERVISE,
  handler: async ({ actor }) => list(actor),
});

const bodySchema = z.object({ tellerId: z.string().min(1) });

/** A surprise count asked of a teller, now. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: SUPERVISE,
  bodySchema,
  handler: async ({ body, actor }) => requestCount(body.tellerId, actor),
});
