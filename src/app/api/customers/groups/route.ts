import { z } from 'zod';
import { route } from '@/core/http/route';
import { assertChatSeen, shownTo } from '@/modules/whatsapp/hidden-chats';
import {
  customerOfGroup,
  groupsAndSuggestions,
  linkGroup,
  unlinkGroup,
} from '@/modules/customers/customer-groups.service';

const querySchema = z.object({ chatId: z.string().min(1).max(40).optional() });

/** One group's customer, for its conversation; or every group with its customer or the one suggested. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: ['customers.whatsapp'],
  querySchema,
  handler: async ({ query, actor }) => {
    if (query.chatId) {
      await assertChatSeen(actor, query.chatId);
      return { customer: await customerOfGroup(query.chatId) };
    }
    return { groups: await groupsAndSuggestions(shownTo(actor)) };
  },
});

const bodySchema = z.object({ chatId: z.string().min(1).max(40), customerId: z.string().min(1).max(40) });

/** A group given to a customer. */
export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['customers.whatsapp', 'customers.view'],
  bodySchema,
  handler: async ({ body, actor, session }) => {
    await assertChatSeen(actor, body.chatId);
    const by = { id: actor.id, name: session.user.fullNameAr || actor.name };
    return { customer: await linkGroup(body.chatId, body.customerId, by) };
  },
});

const unlinkSchema = z.object({ chatId: z.string().min(1).max(40) });

/** The group no longer anyone's. */
export const DELETE = route<unknown, z.infer<typeof unlinkSchema>>({
  permissions: ['customers.whatsapp', 'customers.view'],
  querySchema: unlinkSchema,
  handler: async ({ query, actor, session }) => {
    await assertChatSeen(actor, query.chatId);
    await unlinkGroup(query.chatId, { id: actor.id, name: session.user.fullNameAr || actor.name });
    return { customer: null };
  },
});
