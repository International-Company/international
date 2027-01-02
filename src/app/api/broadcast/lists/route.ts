import { z } from 'zod';
import { route } from '@/core/http/route';
import { saveList } from '@/modules/whatsapp/group-broadcast.service';
import { BROADCAST_ACCESS, senderOf } from '../access';

const bodySchema = z.object({
  name: z.string().min(1).max(60),
  chats: z.array(z.string().regex(/^[\w.-]+@g\.us$/)).min(1).max(300),
});

/** Saves the groups chosen under a name. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: BROADCAST_ACCESS,
  bodySchema,
  handler: async ({ body, actor, session }) => saveList(body.name, body.chats, senderOf(actor, session)),
});
