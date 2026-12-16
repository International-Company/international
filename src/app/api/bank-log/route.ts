import { z } from 'zod';
import { route } from '@/core/http/route';
import { BANK_LOG } from '@/core/security/inquiry';
import { bankLog } from '@/modules/bank/bank-log.service';
import { dayRange, today } from '@/modules/internal-audit/review.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const querySchema = z.object({
  /** The days, as Palestine counts them; today when not given. */
  from: day.optional(),
  to: day.optional(),
  /** Looked for in every day, unless it is asked for within those days alone. */
  q: z.string().trim().max(80).optional(),
  within: z.literal('1').optional(),
  /** Only so many, the newest: what the search box shows while typing. */
  take: z.coerce.number().int().min(1).max(50).optional(),
});

/** The transfers carried out, for the inquiries desk. Read only. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: [BANK_LOG],
  querySchema,
  rateLimit: { key: 'bank-log', limit: 240, windowSeconds: 60 },
  handler: async ({ query }) => {
    const last = query.to ?? query.from ?? today();
    const first = query.from ?? last;
    const [a, b] = first <= last ? [first, last] : [last, first];
    const days = query.q && !query.within ? null : { from: dayRange(a).from, to: dayRange(b).to };
    return bankLog({ days, q: query.q ?? null, take: query.take });
  },
});
