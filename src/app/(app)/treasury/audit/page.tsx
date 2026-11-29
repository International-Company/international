import type { Metadata } from 'next';
import { requirePageAnyPermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { PageHeader } from '@/ui/primitives';
import { AuditView } from './audit-view';

export const metadata: Metadata = { title: 'Internal audit' };
export const dynamic = 'force-dynamic';

/** The supervisor over the teller: the day's review, blind counts, and each teller's record. */
export default async function InternalAuditPage() {
  await requirePageAnyPermission('treasury.supervise', 'treasury.handover.manage');
  const { t } = await getTranslator();
  return (
    <div className="space-y-4">
      <PageHeader title={t('internalAudit.title')} description={t('internalAudit.subtitle')} />
      <AuditView />
    </div>
  );
}
