import type { Metadata } from 'next';
import { requirePageAnyPermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { PageHeader } from '@/ui/primitives';
import { BroadcastView } from './broadcast-view';

export const metadata: Metadata = { title: 'Messages to groups' };
export const dynamic = 'force-dynamic';

/**
 * The prices or a notice to many WhatsApp groups with one press: the tellers'
 * supervisor's screen, and the manager's.
 */
export default async function BroadcastPage() {
  const session = await requirePageAnyPermission('treasury.supervise', 'settings.manage');
  const { t } = await getTranslator();
  return (
    <div className="space-y-4">
      <PageHeader title={t('broadcast.title')} description={t('broadcast.subtitle')} />
      <BroadcastView canSettings={session.user.permissions.includes('settings.manage')} />
    </div>
  );
}
