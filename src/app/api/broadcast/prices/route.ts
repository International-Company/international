import { route } from '@/core/http/route';
import { priceBulletin } from '@/modules/whatsapp/group-broadcast.service';
import { BROADCAST_ACCESS } from '../access';

/** Today's prices written out as the message for the groups. */
export const GET = route({
  anyPermission: BROADCAST_ACCESS,
  handler: async () => ({ text: await priceBulletin() }),
});
