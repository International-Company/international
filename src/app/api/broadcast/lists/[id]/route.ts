import { z } from 'zod';
import { route } from '@/core/http/route';
import { deleteList } from '@/modules/whatsapp/group-broadcast.service';
import { BROADCAST_ACCESS } from '../../access';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });

/** Removes a saved list; the groups themselves are untouched. */
export const DELETE = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: BROADCAST_ACCESS,
  paramsSchema,
  handler: async ({ params }) => deleteList(params.id),
});
