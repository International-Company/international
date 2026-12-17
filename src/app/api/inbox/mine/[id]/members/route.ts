import { z } from 'zod';
import { route } from '@/core/http/route';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { GROUP_KEEPERS, peopleSchema } from '@/modules/whatsapp/group-schemas';
import { assertChatSeen } from '@/modules/whatsapp/hidden-chats';
import { logInbox } from '@/modules/whatsapp/inbox-log';
import { addMembers, groupMembers } from '@/modules/whatsapp/teller-groups.service';

const paramsSchema = z.object({ id: z.string().min(1) });

/** Who is in one of the company number's groups. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  inbox: 'groups',
  paramsSchema,
  handler: async ({ params, actor }) => {
    await assertChatSeen(actor, params.id);
    return groupMembers(OFFICE_OWNER, params.id, actor);
  },
});

const bodySchema = z.object({ people: peopleSchema });

/** People added to it. */
export const POST = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['customers.whatsapp'],
  inbox: 'groups',
  anyPermission: GROUP_KEEPERS,
  paramsSchema,
  bodySchema,
  rateLimit: { key: 'inbox-group-add', limit: 30, windowSeconds: 3600 },
  handler: async ({ params, body, actor }) => {
    await assertChatSeen(actor, params.id);
    const result = await addMembers(OFFICE_OWNER, params.id, body.people, actor);
    if (result.added > 0) await logInbox(actor, params.id, 'GROUP_ADDED');
    return result;
  },
});
