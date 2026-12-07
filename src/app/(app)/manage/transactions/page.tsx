import type { Metadata } from 'next';
import { requirePagePermission } from '@/modules/auth/context';
import { TransactionsView } from './transactions-view';
import { DealLogView, ViewSwitch } from './deal-log-view';

export const metadata: Metadata = { title: 'Transactions' };

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; view?: string }>;
}) {
  const session = await requirePagePermission('exchange.transaction.view');
  // Global search lands here with a customer's code, to show that customer's trades.
  const { search, view } = await searchParams;
  const permissions = session.user.permissions;

  // A teller sees their own work, sorted into kinds, with its totals.
  if (!permissions.includes('exchange.transaction.viewAll')) {
    return <DealLogView permissions={permissions} seesAll={false} initialSearch={search ?? ''} />;
  }

  // A manager keeps the full list, and can open the same log over every teller.
  return (
    <div className="space-y-3">
      <ViewSwitch current={view === 'log' ? 'log' : 'list'} />
      {view === 'log' ? (
        <DealLogView permissions={permissions} seesAll initialSearch={search ?? ''} />
      ) : (
        <TransactionsView permissions={permissions} initialSearch={search ?? ''} />
      )}
    </div>
  );
}
