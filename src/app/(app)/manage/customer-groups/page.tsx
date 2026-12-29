import type { Metadata } from 'next';
import { requirePagePermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { PageHeader } from '@/ui/primitives';
import { GroupsView } from './groups-view';

export const metadata: Metadata = { title: 'Customer groups' };
export const dynamic = 'force-dynamic';

/** Each group of the company number and its customer: those linked, and the rest with who they most likely are. */
export default async function CustomerGroupsPage() {
  const session = await requirePagePermission('customers.whatsapp');
  const { t } = await getTranslator();
  return (
    <div className="space-y-4">
      <PageHeader title={t('customerGroups.title')} description={t('customerGroups.subtitle')} />
      <GroupsView canLink={session.user.permissions.includes('customers.view')} />
    </div>
  );
}
