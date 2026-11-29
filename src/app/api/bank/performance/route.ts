import { z } from 'zod';
import { route } from '@/core/http/route';
import { groupPerformance, startOfToday } from '@/modules/bank/group-performance.service';

const querySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(1),
});

/** Each forwarding group's work: today, or the days asked for. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  querySchema,
  handler: async ({ query }) => {
    const from = new Date(startOfToday().getTime() - (query.days - 1) * 86_400_000);
    return groupPerformance(from, new Date());
  },
});

/** Today's report sent on WhatsApp now, without waiting for the evening. */
export const POST = route({
  anyPermission: ['treasury.handover.manage', 'settings.manage'],
  handler: async () => {
    const { sendDailyReport } = await import('@/modules/bank/daily-report.service');
    return { sent: await sendDailyReport({ force: true }) };
  },
});
