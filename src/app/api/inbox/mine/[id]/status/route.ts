import { z } from 'zod';
import { route } from '@/core/http/route';
import { CHAT_STATUSES } from '@/modules/whatsapp/chat-status';
import { setChatStatus } from '@/modules/whatsapp/teller-whatsapp.service';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { logInbox } from '@/modules/whatsapp/inbox-log';
import { assertChatSeen } from '@/modules/whatsapp/hidden-chats';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });
const bodySchema = z.object({ status: z.enum(CHAT_STATUSES) });

/** One of the teller's own conversations put as open, waiting on the customer, or done. */
export const PUT = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor }) => {
    await assertChatSeen(actor, params.id);
    const { changed, ...standing } = await setChatStatus(OFFICE_OWNER, params.id, body.status);
    if (changed) await logInbox(actor, params.id, body.status);
    return standing;
  },
});
