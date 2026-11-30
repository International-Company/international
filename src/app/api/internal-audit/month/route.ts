import { z } from 'zod';
import { route } from '@/core/http/route';
import { SUPERVISE } from '@/modules/internal-audit/review.service';
import { monthReport, sendMonthReport, tellerFile } from '@/modules/internal-audit/audit-month.service';

const month = z.string().regex(/^\d{4}-\d{2}$/);
const querySchema = z.object({ month, tellerId: z.string().min(1).max(100).optional() });

/** The month of the smart audit — or, with a teller, that teller's file for it. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  anyPermission: SUPERVISE,
  querySchema,
  handler: async ({ query, actor }) => (query.tellerId ? tellerFile(query.tellerId, query.month, actor) : monthReport(query.month, actor)),
});

const bodySchema = z.object({ action: z.literal('send'), month });

/** The month's report sent to management on WhatsApp. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: SUPERVISE,
  bodySchema,
  handler: async ({ body, actor }) => sendMonthReport(body.month, actor),
});
