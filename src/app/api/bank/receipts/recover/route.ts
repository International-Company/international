import { route } from '@/core/http/route';
import { recoverReceipts } from '@/modules/bank/group-marks.service';

/**
 * Receipts sent in the groups for transfers forwarded there by hand, found
 * again and tied to their transfers: the last two days, read and checked as
 * any receipt is.
 */
export const POST = route({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  handler: async ({ actor }) => recoverReceipts(actor),
});
