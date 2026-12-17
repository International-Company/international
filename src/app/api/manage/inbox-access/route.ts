import { z } from 'zod';
import { route } from '@/core/http/route';
import { INBOX_SWITCHES, inboxAccess, setInboxAccess } from '@/modules/whatsapp/inbox-access.service';

/** What each person may do in the customers' WhatsApp. */
export const GET = route({
  permissions: ['users.roles.assign'],
  handler: async () => inboxAccess(),
});

const bodySchema = z.object({
  people: z.array(z.string().min(1).max(40)).min(1).max(200),
  right: z.enum(INBOX_SWITCHES),
  on: z.boolean(),
});

/** One thing given to these people, or taken from them. */
export const PUT = route<z.infer<typeof bodySchema>>({
  permissions: ['users.roles.assign'],
  bodySchema,
  handler: async ({ body, actor, session }) =>
    setInboxAccess(body.people, body.right, body.on, { ...actor, name: session.user.fullNameAr || actor.name }),
});
