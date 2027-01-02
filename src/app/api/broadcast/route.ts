import { z } from 'zod';
import { route } from '@/core/http/route';
import {
  broadcastSettings,
  recentBroadcasts,
  savedLists,
  startBroadcast,
  templates,
} from '@/modules/whatsapp/group-broadcast.service';
import { BROADCAST_KINDS, MAX_BROADCAST_TEXT } from '@/modules/whatsapp/group-broadcast';
import { BROADCAST_ACCESS, senderOf } from './access';

/** The screen's state: the switches, the saved lists and notices, and the last messages sent. */
export const GET = route({
  anyPermission: BROADCAST_ACCESS,
  handler: async () => {
    const [config, lists, notices, recent] = await Promise.all([
      broadcastSettings(),
      savedLists(),
      templates(),
      recentBroadcasts(),
    ]);
    return { ...config, lists, templates: notices, recent };
  },
});

const bodySchema = z.object({
  kind: z.enum(BROADCAST_KINDS),
  text: z.string().max(MAX_BROADCAST_TEXT + 500),
  photo: z.string().max(12_000_000).optional(),
  chats: z.array(z.string().regex(/^[\w.-]+@g\.us$/)).min(1).max(300),
});

/** Sends a message to the groups chosen, one after another; answers at once with its id. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: BROADCAST_ACCESS,
  bodySchema,
  handler: async ({ body, actor, session }) => startBroadcast(body, senderOf(actor, session)),
});
