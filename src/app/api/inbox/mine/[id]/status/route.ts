import { z } from 'zod';
import { route } from '@/core/http/route';
import { CHAT_STATUSES } from '@/modules/whatsapp/chat-status';
import { setChatStatus } from '@/modules/whatsapp/teller-whatsapp.service';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });
const bodySchema = z.object({ status: z.enum(CHAT_STATUSES) });

/** One of the teller's own conversations put as open, waiting on the customer, or done. */
export const PUT = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor }) => setChatStatus(actor.id, params.id, body.status),
});
