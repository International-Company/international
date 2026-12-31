import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAnyPermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { usdtCustomers } from '@/modules/usdt/customer-profile.service';
import { toJsonSafe } from '@/core/http/json';
import { PageHeader } from '@/ui/primitives';
import { CustomersView, type DirectoryRow } from './customers-view';

export const metadata: Metadata = { title: 'USDT customers' };
export const dynamic = 'force-dynamic';

/**
 * The customers who deal in USDT, each a door to their file. The whole
 * directory comes with the page, so the search answers as the teller types.
 */
export default async function UsdtCustomersPage() {
  await requirePageAnyPermission('usdt.counter.use', 'usdt.withdrawal.use');
  const { t } = await getTranslator();
  const rows = toJsonSafe(await usdtCustomers(null)) as unknown as DirectoryRow[];

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('usdtCustomers.title')}
        description={t('usdtCustomers.subtitle')}
        breadcrumb={
          <Link href="/counter/usdt" className="text-xs text-content-secondary hover:text-primary-text">
            ← USDT
          </Link>
        }
      />
      <CustomersView rows={rows} />
    </div>
  );
}
