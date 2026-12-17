import { z } from 'zod';
import { route } from '@/core/http/route';
import { followGroup, numberGroups } from '@/modules/whatsapp/teller-whatsapp.service';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { assertGroupSeen, hiddenAddresses, seesHidden } from '@/modules/whatsapp/hidden-chats';

/** Every group the teller's own number is in, and which of them the teller follows. */
export const GET = route({
  permissions: ['customers.whatsapp'],
  inbox: 'groups',
  handler: async ({ actor }) => {
    const groups = await numberGroups(OFFICE_OWNER);
    if (seesHidden(actor)) return groups;
    const hidden = await hiddenAddresses(actor);
    return groups.filter((group) => !hidden.has(group.chat));
  },
});

const bodySchema = z.object({
  chat: z.string().trim().min(5).max(80),
  follow: z.boolean(),
});

/** Follows one of the number's groups from the inbox, or stops following it. */
export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['customers.whatsapp'],
  inbox: 'groups',
  bodySchema,
  handler: async ({ body, actor }) => {
    await assertGroupSeen(actor, body.chat);
    return followGroup(OFFICE_OWNER, body.chat, body.follow);
  },
});
