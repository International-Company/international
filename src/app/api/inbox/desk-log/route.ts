import { z } from 'zod';
import { errors } from '@/core/errors/app-error';
import { route } from '@/core/http/route';
import { dayRange, today } from '@/modules/internal-audit/review.service';
import { deskLog } from '@/modules/whatsapp/desk-log.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const querySchema = z.object({ user: z.string().min(1).max(40), from: day.optional(), to: day.optional() });

const MAX_DAYS = 31;

/** One inquiries person's work over some days, for who watches the conversations. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: ['customers.whatsapp.monitor'],
  // Never for the desk itself, whatever else it was given.
  notForInquiry: true,
  querySchema,
  rateLimit: { key: 'desk-log', limit: 60, windowSeconds: 60 },
  handler: async ({ query }) => {
    const last = query.to ?? query.from ?? today();
    const first = query.from ?? last;
    const [a, b] = first <= last ? [first, last] : [last, first];
    const range = { from: dayRange(a).from, to: dayRange(b).to };
    // Half a day over: the clock's change makes one day longer.
    if ((range.to.getTime() - range.from.getTime()) / 86_400_000 > MAX_DAYS + 0.5) {
      throw errors.validation([{ path: 'from', message: `اختر ${MAX_DAYS} يوماً على الأكثر` }]);
    }
    return deskLog(query.user, range);
  },
});
