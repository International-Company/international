import { z } from 'zod';
import { route } from '@/core/http/route';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { GROUP_KEEPERS, MAX_GROUP_NAME, peopleSchema } from '@/modules/whatsapp/group-schemas';
import { logInbox } from '@/modules/whatsapp/inbox-log';
import { createGroup } from '@/modules/whatsapp/teller-groups.service';

const bodySchema = z.object({ name: z.string().trim().min(1).max(MAX_GROUP_NAME), people: peopleSchema });

/** A new WhatsApp group of the company's number, with people in it. */
export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['customers.whatsapp'],
  inbox: 'groups',
  anyPermission: GROUP_KEEPERS,
  bodySchema,
  // Groups made one after another are what gets a number stopped by WhatsApp.
  rateLimit: { key: 'inbox-group-new', limit: 10, windowSeconds: 3600 },
  handler: async ({ body, actor }) => {
    const made = await createGroup(OFFICE_OWNER, body.name, body.people, actor);
    await logInbox(actor, made.id, 'GROUP_MADE');
    return made;
  },
});
