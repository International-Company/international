import { z } from 'zod';
import { route } from '@/core/http/route';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { GROUP_KEEPERS, personSchema } from '@/modules/whatsapp/group-schemas';
import { assertChatSeen } from '@/modules/whatsapp/hidden-chats';
import { inviteToGroup } from '@/modules/whatsapp/teller-groups.service';

const paramsSchema = z.object({ id: z.string().min(1) });
const bodySchema = z.object({ person: personSchema });

/** The group's link, sent to a person WhatsApp would not add to it. */
export const POST = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  inbox: 'reply',
  anyPermission: GROUP_KEEPERS,
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor, session }) => {
    await assertChatSeen(actor, params.id);
    const by = { id: actor.id, name: session.user.fullNameAr || actor.name };
    return inviteToGroup(OFFICE_OWNER, params.id, body.person, by, actor);
  },
});
