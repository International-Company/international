import type { Metadata } from 'next';
import { requirePageAnyPermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { PageHeader } from '@/ui/primitives';
import { MyReviewsView } from './my-reviews-view';

export const metadata: Metadata = { title: 'Review notes' };
export const dynamic = 'force-dynamic';

/** A teller's notes from the supervisor's review, each to be answered; and their own blind count. */
export default async function MyReviewsPage() {
  await requirePageAnyPermission('exchange.machine.use', 'exchange.transaction.create');
  const { t } = await getTranslator();
  return (
    <div className="space-y-4">
      <PageHeader title={t('internalAudit.myTitle')} description={t('internalAudit.mySubtitle')} />
      <MyReviewsView />
    </div>
  );
}
