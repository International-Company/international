import { route } from '@/core/http/route';
import { recentGroupDone } from '@/modules/bank/group-done-alerts';

/** Transfers the groups carried out in the last half hour, for the card on every page. */
export const GET = route({
  anyPermission: ['bank.execute', 'exchange.transfer.confirm'],
  handler: async ({ actor }) => recentGroupDone(actor.id),
});
