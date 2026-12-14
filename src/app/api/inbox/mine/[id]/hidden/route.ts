import { z } from 'zod';
import { route } from '@/core/http/route';
import { setHidden } from '@/modules/whatsapp/hidden-chats';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });
const bodySchema = z.object({ hidden: z.boolean() });

/** One of the company number's conversations kept from the staff, or shown to them again: the manager's alone. */
export const PUT = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp.monitor'],
  paramsSchema,
  bodySchema,
  handler: async ({ params, body }) => setHidden(params.id, body.hidden),
});
