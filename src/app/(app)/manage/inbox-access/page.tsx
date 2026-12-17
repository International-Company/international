import type { Metadata } from 'next';
import { requirePagePermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { inboxAccess } from '@/modules/whatsapp/inbox-access.service';
import { PageHeader } from '@/ui/primitives';
import { InboxAccessView } from './inbox-access-view';

export const metadata: Metadata = { title: 'Customer WhatsApp rights' };
export const dynamic = 'force-dynamic';

/** صلاحيات واتساب — what each person sees and may do in the customers' conversations. */
export default async function InboxAccessPage() {
  await requirePagePermission('users.roles.assign');
  const { t } = await getTranslator();
  return (
    <div className="space-y-4">
      <PageHeader title={t('inboxAccess.title')} description={t('inboxAccess.subtitle')} />
      <InboxAccessView initial={await inboxAccess()} />
    </div>
  );
}
