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
  /** Looked for in every day. */
  q: z.string().trim().max(80).optional(),
});

/** The transfers carried out, for the inquiries desk. Read only. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: [BANK_LOG],
  querySchema,
  rateLimit: { key: 'bank-log', limit: 120, windowSeconds: 60 },
  handler: async ({ query }) => {
    const last = query.to ?? query.from ?? today();
    const first = query.from ?? last;
    const [a, b] = first <= last ? [first, last] : [last, first];
    return bankLog({ from: dayRange(a).from, to: dayRange(b).to, q: query.q ?? null });
  },
});
