import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { inboxMay } from '@/core/security/inbox-access';
import { inquiryOnly } from '@/core/security/inquiry';
import { requirePagePermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { PageHeader } from '@/ui/primitives';
import { RemitDesk } from './remit-desk';

export const metadata: Metadata = { title: 'Remittance board' };
export const dynamic = 'force-dynamic';

/** The remittances taken from WhatsApp, each followed from the notice to the money paid. */
export default async function RemittanceBoardPage() {
  const session = await requirePagePermission('customers.whatsapp');
  // The inquiries desk follows a remittance from its own page, without the sums.
  if (inquiryOnly(session.user.permissions)) redirect('/inquiry');
  if (!inboxMay(session.user.permissions, 'notices')) redirect('/no-access?need=customers.whatsapp');
  const { t } = await getTranslator();
  return (
    <div className="space-y-4">
      <PageHeader title={t('remitBoard.title')} description={t('remitBoard.subtitle')} />
      <RemitDesk everyone={session.user.permissions.includes('customers.whatsapp.monitor')} />
    </div>
  );
}
