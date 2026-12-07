import type { Metadata } from 'next';
import { inquiryOnly } from '@/core/security/inquiry';
import { requirePagePermission } from '@/modules/auth/context';
import { InboxView } from './inbox-view';

export const metadata: Metadata = { title: 'Customer WhatsApp' };
export const dynamic = 'force-dynamic';

export default async function InboxPage() {
  const session = await requirePagePermission('customers.whatsapp');
  // The view draws its own title: a conversation open on a phone hides it.
  return (
    <InboxView
      canWatch={session.user.permissions.includes('customers.whatsapp.monitor')}
      // The inquiries desk answers; it takes no remittance from a conversation.
      canNotice={!inquiryOnly(session.user.permissions)}
    />
  );
}
