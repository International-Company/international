import { route } from '@/core/http/route';
import { inquiryOnly } from '@/core/security/inquiry';
import * as settings from '@/modules/settings/settings.service';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { seesHidden } from '@/modules/whatsapp/hidden-chats';
import { unreadCount as officeUnread } from '@/modules/whatsapp/bot-store';
import { unreadCount as mineUnread, waitingLong } from '@/modules/whatsapp/teller-whatsapp.service';

/**
 * What waits unread for whoever asks: the private number's, which everyone with
 * the inbox shares, and the company's. The sidebar shows the company's beside the inbox.
 */
export const GET = route({
  permissions: ['customers.whatsapp'],
  handler: async ({ actor }) => {
    const [office, mine, late] = await Promise.all([
      officeUnread(),
      mineUnread(OFFICE_OWNER, { withHidden: seesHidden(actor) }),
      // The inquiries desk watches over the replies: told of each customer who has waited too long.
      inquiryOnly(actor.permissions)
        ? settings.getNumber('inbox.waitAlertMinutes').then((minutes) => waitingLong(OFFICE_OWNER, minutes))
        : [],
    ]);
    return { office, mine, total: office + mine, late };
  },
});
