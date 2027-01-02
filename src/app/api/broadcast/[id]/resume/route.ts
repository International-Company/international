import { z } from 'zod';
import { route } from '@/core/http/route';
import { resumeBroadcast } from '@/modules/whatsapp/group-broadcast.service';
import { BROADCAST_ACCESS, senderOf } from '../../access';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });

/** Sends again to the groups that failed and those not reached. */
export const POST = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: BROADCAST_ACCESS,
  paramsSchema,
  handler: async ({ params, actor, session }) => resumeBroadcast(params.id, senderOf(actor, session)),
});
