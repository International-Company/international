import { route } from '@/core/http/route';
import { inboxStaff } from '@/modules/whatsapp/hidden-chats';

/** The people a conversation can be hidden from: for the manager choosing them. */
export const GET = route({
  permissions: ['customers.whatsapp.monitor'],
  handler: async () => inboxStaff(),
});
