import { z } from 'zod';
import { route } from '@/core/http/route';
import { errors } from '@/core/errors/app-error';
import { receiptTrail } from '@/modules/bank/receipts-archive.service';

const querySchema = z.object({
  kind: z.enum(['deal', 'request', 'tiktok']),
  refId: z.string().min(1).max(40),
  receiptId: z.string().min(1).max(80),
});

/** A transfer followed along its way, from where it came to the receipt that closed it. Read only. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  querySchema,
  handler: async ({ query }) => {
    const trail = await receiptTrail(query.kind, query.refId, query.receiptId);
    if (!trail) throw errors.notFound('Transfer', query.refId);
    return trail;
  },
});
