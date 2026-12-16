import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { inquiryOnly } from '@/core/security/inquiry';
import { requirePagePermission } from '@/modules/auth/context';
import { inquiryStaff } from '@/modules/whatsapp/desk-log.service';
import { PageHeader } from '@/ui/primitives';
import { InquiryLogView } from './inquiry-log-view';

export const metadata: Metadata = { title: 'Inquiries work log' };
export const dynamic = 'force-dynamic';

/** What each of the inquiries desk answered and did, for who watches the conversations. */
export default async function InquiryLogPage() {
  const session = await requirePagePermission('customers.whatsapp.monitor');
  // Never for the desk itself, whatever else it was given.
  if (inquiryOnly(session.user.permissions)) redirect('/inquiry');
  return (
    <div className="space-y-4">
      <PageHeader title="سجل موظف الاستعلامات" description="ردوده على العملاء وسرعتها، وما قام به خلال اليوم." />
      <InquiryLogView staff={await inquiryStaff()} />
    </div>
  );
}
