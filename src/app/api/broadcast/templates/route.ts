import { z } from 'zod';
import { route } from '@/core/http/route';
import { saveTemplate } from '@/modules/whatsapp/group-broadcast.service';
import { MAX_BROADCAST_TEXT } from '@/modules/whatsapp/group-broadcast';
import { BROADCAST_ACCESS, senderOf } from '../access';

const bodySchema = z.object({
  title: z.string().min(1).max(60),
  text: z.string().min(1).max(MAX_BROADCAST_TEXT),
});

/** Keeps a notice to be sent again. */
export const POST = route<z.infer<typeof bodySchema>>({
  anyPermission: BROADCAST_ACCESS,
  bodySchema,
  handler: async ({ body, actor, session }) => saveTemplate(body.title, body.text, senderOf(actor, session)),
});
