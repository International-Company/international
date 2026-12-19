import type { Metadata } from 'next';
import { prisma } from '@/core/db/prisma';
import { requirePageAnyPermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { PageHeader } from '@/ui/primitives';
import { MyCountsView } from './my-counts-view';

export const metadata: Metadata = { title: 'My till counts' };
export const dynamic = 'force-dynamic';

/**
 * A teller counts their own till here and sends it to the manager to approve.
 *
 * Their counts, after the fact. They see what each count found
 * once it is saved — never what their drawer should hold beforehand, which is
 * what keeps the count worth taking.
 */
export default async function MyCountsPage() {
  await requirePageAnyPermission('exchange.machine.use', 'exchange.transaction.create');
  const { t } = await getTranslator();

  const all = await prisma.currency.findMany({
    orderBy: { sortOrder: 'asc' },
    select: { code: true, decimals: true, nameEn: true, nameAr: true, isActive: true, kind: true },
  });
  const currencies = all.map(({ code, decimals }) => ({ code, decimals }));
  const countable = all
    .filter((row) => row.isActive && row.kind !== 'CRYPTO')
    .map(({ code, decimals, nameEn, nameAr }) => ({ code, decimals, nameEn, nameAr }));

  return (
    <div className="space-y-4">
      <PageHeader title={t('till.mine')} description={t('till.mineHint')} />
      <MyCountsView currencies={currencies} countable={countable} />
    </div>
  );
}
