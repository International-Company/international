import type { Metadata } from 'next';
import { inquiryOnly } from '@/core/security/inquiry';
import { inboxRights, noticesRefused } from '@/core/security/inbox-access';
import { requirePagePermission } from '@/modules/auth/context';
import { keepsGroups } from '@/modules/whatsapp/group-schemas';
import { InboxView } from './inbox-view';

export const metadata: Metadata = { title: 'Customer WhatsApp' };
export const dynamic = 'force-dynamic';

export default async function InboxPage() {
  const session = await requirePagePermission('customers.whatsapp');
  // The view draws its own title: a conversation open on a phone hides it.
  return (
    <InboxView
      canWatch={session.user.permissions.includes('customers.whatsapp.monitor')}
      // Making groups and adding people to them: the supervisor and the manager.
      canGroup={keepsGroups(session.user.permissions)}
      // The inquiries desk answers; it takes remittances only when the manager allowed it,
      // and never records their money.
      canNotice={!noticesRefused(session.user.permissions)}
      // They watch over the replies: who waits, and who has waited too long.
      monitor={inquiryOnly(session.user.permissions)}
      may={inboxRights(session.user.permissions)}
      canPay={!inquiryOnly(session.user.permissions)}
      // Giving a group to its customer: who may look customers up.
      canLinkCustomers={session.user.permissions.includes('customers.view')}
    />
  );
}
