import { route } from '@/core/http/route';
import { broadcastGroups } from '@/modules/whatsapp/group-broadcast.service';
import { BROADCAST_ACCESS } from '../access';

/** Every group of the office's numbers, each with the kind the office knows it as. */
export const GET = route({
  anyPermission: BROADCAST_ACCESS,
  handler: async () => broadcastGroups(),
});
