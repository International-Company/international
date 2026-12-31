import { z } from 'zod';
import { route } from '@/core/http/route';
import * as settings from '@/modules/settings/settings.service';
import { receiptTargets } from '@/modules/customers/customer-groups.service';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });

/**
 * A customer's own groups, for the receiving screen: each with the photos posted
 * in it lately, that the receipt may answer, and whether sending there starts on.
 */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: ['usdt.counter.use', 'usdt.withdrawal.use'],
  paramsSchema,
  handler: async ({ params }) => ({
    groups: await receiptTargets(params.id),
    sendByDefault: await settings.getBoolean('usdt.groupReceiptDefault').catch(() => false),
  }),
});
