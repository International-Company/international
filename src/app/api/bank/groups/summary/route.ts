import { route } from '@/core/http/route';
import { feedSummary } from '@/modules/bank/group-feed.service';

/** Each followed group in a line: its last message, today's count, and what waits in it. */
export const GET = route({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  handler: async ({ actor }) => feedSummary(actor),
});
