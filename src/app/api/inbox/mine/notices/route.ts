import { z } from 'zod';
import { route } from '@/core/http/route';
import { createNotice, createOutgoing, listNotices } from '@/modules/whatsapp/remittance-notice.service';
import { INQUIRY_REMITTANCES } from '@/core/security/inquiry';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { assertChatSeen, assertMessageSeen, seesHidden } from '@/modules/whatsapp/hidden-chats';

/** The teller's remittance notices: those being checked, and the last days' others. */
export const GET = route({
  permissions: ['customers.whatsapp'],
  notForInquiry: INQUIRY_REMITTANCES,
  handler: async ({ actor }) => listNotices(OFFICE_OWNER, { withHidden: seesHidden(actor) }),
});

const bodySchema = z.union([
  z.object({ messageId: z.string().min(1).max(40) }),
  /** A remittance the customer sends, opened from their conversation. */
  z.object({ chatId: z.string().min(1).max(40), direction: z.literal('OUT') }),
]);

/** A photo of a customer's conversation, taken as a remittance notice. */
export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['customers.whatsapp'],
  notForInquiry: INQUIRY_REMITTANCES,
  bodySchema,
  handler: async ({ body, actor }) => {
    if ('direction' in body) {
      await assertChatSeen(actor, body.chatId);
      return createOutgoing(OFFICE_OWNER, body.chatId);
    }
    await assertMessageSeen(actor, body.messageId);
    return createNotice(OFFICE_OWNER, body.messageId);
  },
});
