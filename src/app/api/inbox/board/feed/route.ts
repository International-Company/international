import { z } from 'zod';
import { route } from '@/core/http/route';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { toJsonSafe } from '@/core/http/json';
import { feedGroups, feedMessages } from '@/modules/whatsapp/remit-feed.service';

const querySchema = z.object({
  chat: z.string().max(120).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

/** The agents' groups, and — one asked for — its talk, each message tied to its remittance. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: ['customers.whatsapp'],
  inbox: 'notices',
  notForInquiry: true,
  querySchema,
  handler: async ({ actor, query }) => {
    const viewer = { id: OFFICE_OWNER, all: actor.permissions.includes('customers.whatsapp.monitor'), reader: actor };
    const groups = await feedGroups(viewer);
    const chat = query.chat && groups.some((group) => group.id === query.chat) ? query.chat : (groups[0]?.id ?? null);
    const range = {
      from: query.from ? new Date(query.from) : new Date(Date.now() - 2 * 24 * 60 * 60_000),
      to: query.to ? new Date(query.to) : new Date(),
    };
    return toJsonSafe({ groups, chat, messages: chat ? await feedMessages(viewer, chat, range) : [] });
  },
});
