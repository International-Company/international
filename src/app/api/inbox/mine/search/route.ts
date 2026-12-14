import { z } from 'zod';
import { route } from '@/core/http/route';
import { searchMessages } from '@/modules/whatsapp/teller-whatsapp.service';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { seesHidden } from '@/modules/whatsapp/hidden-chats';

const querySchema = z.object({ q: z.string().trim().min(2).max(80) });

/** Words looked for in every message of the teller's own number: only ever theirs. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: ['customers.whatsapp'],
  querySchema,
  handler: async ({ query, actor }) => searchMessages(OFFICE_OWNER, query.q, { withHidden: seesHidden(actor) }),
});
