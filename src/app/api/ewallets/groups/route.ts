import { route } from '@/core/http/route';
import { groupChoices } from '@/modules/treasury/ewallet-statement.service';

/** The office numbers' groups, to link a wallet to. */
export const GET = route({
  permissions: ['treasury.handover.manage'],
  handler: async ({ actor }) => groupChoices(actor),
});
