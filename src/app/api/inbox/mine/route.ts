import { z } from 'zod';
import { route } from '@/core/http/route';
import { listChats, startChat } from '@/modules/whatsapp/teller-whatsapp.service';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { seesHidden } from '@/modules/whatsapp/hidden-chats';

/** The company's number: its conversations, the same for everyone with the inbox. */
export const GET = route({
  permissions: ['customers.whatsapp'],
  handler: async ({ actor }) => listChats(OFFICE_OWNER, { withHidden: seesHidden(actor) }),
});

const bodySchema = z.object({
  phone: z.string().trim().min(5).max(30),
  text: z.string().trim().min(1).max(2000),
});

export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['customers.whatsapp'],
  bodySchema,
  handler: async ({ body, actor, session }) =>
    startChat(OFFICE_OWNER, body.phone, body.text, session.user.fullNameAr || actor.name, { withHidden: seesHidden(actor) }),
});
