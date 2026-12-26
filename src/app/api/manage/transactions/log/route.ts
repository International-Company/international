import { z } from 'zod';
import { route } from '@/core/http/route';
import { dealLog, isLogTab } from '@/modules/exchange/deal-log.service';

const querySchema = z.object({
  tab: z.string().optional(),
  status: z.string().optional(),
  currency: z.string().max(10).optional(),
  search: z.string().max(100).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  tellerId: z.string().max(60).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

/** The teller's own deals and TikTok withdrawals, sorted into tabs, with their totals. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: ['exchange.transaction.view'],
  querySchema,
  handler: async ({ query, actor }) => {
    const day = (text?: string) => {
      if (!text) return undefined;
      const date = new Date(text);
      return Number.isNaN(date.getTime()) ? undefined : date;
    };
    return dealLog(
      {
        tab: query.tab && isLogTab(query.tab) ? query.tab : 'ALL',
        status: query.status || undefined,
        currency: query.currency || undefined,
        search: query.search || undefined,
        from: day(query.from),
        to: day(query.to),
        tellerId: query.tellerId || undefined,
        page: query.page,
        pageSize: query.pageSize,
      },
      actor,
    );
  },
});
