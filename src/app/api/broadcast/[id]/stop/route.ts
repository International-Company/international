import { z } from 'zod';
import { route } from '@/core/http/route';
import { stopBroadcast } from '@/modules/whatsapp/group-broadcast.service';
import { BROADCAST_ACCESS, senderOf } from '../../access';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });

/** Stops a message being sent; the groups not reached yet stay waiting. */
export const POST = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: BROADCAST_ACCESS,
  paramsSchema,
  handler: async ({ params, actor, session }) => stopBroadcast(params.id, senderOf(actor, session)),
});
