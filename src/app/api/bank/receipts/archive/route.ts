import { z } from 'zod';
import { route } from '@/core/http/route';
import { receiptsArchive } from '@/modules/bank/receipts-archive.service';
import { dayRange, today } from '@/modules/internal-audit/review.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const querySchema = z.object({
  /** From this day to that one, as Palestine counts days; the last 7 days when not given. */
  from: day.optional(),
  to: day.optional(),
  q: z.string().max(80).optional(),
  category: z.enum(['machine', 'remittance', 'request', 'tiktok']).optional(),
  source: z.enum(['group', 'desk']).optional(),
  limit: z.coerce.number().int().min(1).max(300).default(60),
});

/** Every receipt the transfers carry, between two days, found by what was typed. Read only. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  querySchema,
  handler: async ({ query }) => {
    const last = query.to ?? today();
    const first = query.from ?? new Date(new Date(`${last}T12:00:00Z`).getTime() - 6 * 86_400_000).toISOString().slice(0, 10);
    const [a, b] = first <= last ? [first, last] : [last, first];
    return receiptsArchive({
      from: dayRange(a).from,
      to: dayRange(b).to,
      q: query.q ?? null,
      category: query.category ?? null,
      source: query.source ?? null,
      limit: query.limit,
    });
  },
});
