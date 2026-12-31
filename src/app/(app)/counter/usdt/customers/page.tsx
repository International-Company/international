import type { Metadata } from 'next';
import Link from 'next/link';
import { Search, Users } from 'lucide-react';
import { requirePageAnyPermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { usdtCustomers } from '@/modules/usdt/customer-profile.service';
import { Badge, Card, EmptyState, PageHeader } from '@/ui/primitives';
import { DateText, Money } from '@/ui/display';

export const metadata: Metadata = { title: 'USDT customers' };
export const dynamic = 'force-dynamic';

/**
 * The customers who deal in USDT, the latest first, each a door to their file:
 * how much they brought and bought, and when they were last in. The search
 * looks through every customer by name, code or number.
 */
export default async function UsdtCustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requirePageAnyPermission('usdt.counter.use', 'usdt.withdrawal.use');
  const { t } = await getTranslator();
  const { q } = await searchParams;
  const term = q?.trim().slice(0, 80) || '';
  const rows = await usdtCustomers(term || null);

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

      <form action="/counter/usdt/customers" className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-content-tertiary" />
        <input
          name="q"
          defaultValue={term}
          placeholder={t('usdtCustomers.search')}
          className="h-11 w-full rounded-[var(--radius-control)] border border-border-base bg-surface ps-9 pe-3 text-sm text-content outline-none focus:border-primary"
        />
      </form>

      {rows.length === 0 ? (
        <Card>
          <EmptyState icon={<Users />} title={term ? t('usdtCustomers.noMatch') : t('usdtCustomers.none')} />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-border-subtle">
            {rows.map((row) => (
              <li key={row.id}>
                <Link
                  href={`/counter/usdt/customers/${row.id}`}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-surface-hover"
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-content">{row.fullNameAr || row.fullNameEn}</span>
                      {row.isBlocked && <Badge tone="danger">{t('usdtCustomers.blocked')}</Badge>}
                      {row.groups > 0 && <Badge tone="success">{t('usdtCustomers.hasGroup')}</Badge>}
                    </span>
                    <span className="mt-0.5 flex items-center gap-2 text-xs text-content-tertiary">
                      <span className="font-mono ltr-content">{row.code}</span>
                      {row.phone && <span className="ltr-content">{row.phone}</span>}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-content-secondary">
                    <span>
                      {t('usdtCustomers.brought')}{' '}
                      <Money value={row.inCoins.toString()} className="font-semibold text-content" /> ({row.inDeals})
                    </span>
                    <span>
                      {t('usdtCustomers.bought')}{' '}
                      <Money value={row.outCoins.toString()} className="font-semibold text-content" /> ({row.outDeals})
                    </span>
                    {row.lastAt && (
                      <span className="text-content-tertiary">
                        <DateText value={row.lastAt.toISOString()} relative />
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
