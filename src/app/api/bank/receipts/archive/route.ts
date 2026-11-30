import { z } from 'zod';
import { route } from '@/core/http/route';
import { receiptsArchive } from '@/modules/bank/receipts-archive.service';
import { startOfToday } from '@/modules/bank/group-performance.service';

const querySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(7),
  q: z.string().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(60),
});

/** Every receipt the transfers carry, over the days asked, found by what was typed. Read only. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  querySchema,
  handler: async ({ query }) =>
    receiptsArchive({
      from: new Date(startOfToday().getTime() - (query.days - 1) * 86_400_000),
      to: new Date(),
      q: query.q ?? null,
      limit: query.limit,
    }),
});
