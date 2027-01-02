import { z } from 'zod';
import { route } from '@/core/http/route';
import { broadcastDetail } from '@/modules/whatsapp/group-broadcast.service';
import { BROADCAST_ACCESS } from '../access';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });

/** A message and how far it got in each group. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: BROADCAST_ACCESS,
  paramsSchema,
  handler: async ({ params }) => broadcastDetail(params.id),
});
