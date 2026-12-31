import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePagePermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { getById, movableTellers } from '@/modules/exchange/transaction.service';
import { historyFor } from '@/modules/audit/audit.service';
import { listProofs } from '@/modules/exchange/remittance.service';
import { transferChannels } from '@/modules/exchange/machine.service';
import { isAppError } from '@/core/errors/app-error';
import { toJsonSafe } from '@/core/http/json';
import { PageHeader } from '@/ui/primitives';
import { dealParts } from '@/modules/bank/transfer-payments.service';
import { noticesOf } from '@/modules/usdt/arrival-notice.service';
import { prisma } from '@/core/db/prisma';
import { TransactionDetail } from './transaction-detail';
import { TRACKED_TYPES, trackingOn } from '@/modules/usdt/tracking.service';

export const metadata: Metadata = { title: 'Transaction' };
export const dynamic = 'force-dynamic';

export default async function TransactionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePagePermission('exchange.transaction.view');
  const { t } = await getTranslator();

  let transaction;
  try {
    transaction = await getById(id, {
      id: session.user.id,
      name: session.user.fullNameEn,
      permissions: session.user.permissions,
    });
  } catch (error) {
    if (isAppError(error) && error.code === 'NOT_FOUND') notFound();
    throw error;
  }

  const history = await historyFor('Transaction', id);
  const parts = (await dealParts([id])).get(id) ?? null;
  const proofs = await listProofs(id);
  const notices = await noticesOf(transaction);
  // A remittance paid partly in other money, and the exchange that paid it: each points to the other.
  const paired = transaction.pairedId
    ? await prisma.transaction.findUnique({
        where: { id: transaction.pairedId },
        select: { id: true, reference: true, type: true, fromCurrency: true, fromAmount: true, toCurrency: true, toAmount: true },
      })
    : null;
  // Only for whoever can act on it: a teller has no reason to read the staff list.
  const tellers = session.user.permissions.includes('exchange.transaction.reverse')
    ? await movableTellers()
    : [];

  // The accounts a payment can be put right to, on a remittance sent.
  const channels =
    transaction.type === 'REMITTANCE_OUT' || transaction.type === 'PAYPAL_OUT'
      ? await transferChannels()
      : [];

  return (
    <div className="space-y-4">
      <PageHeader
        title={<span className="font-mono ltr-content">{transaction.reference}</span>}
        breadcrumb={
          <Link
            href="/manage/transactions"
            className="text-xs text-content-secondary hover:text-primary-text"
          >
            ← {t('transactions.title')}
          </Link>
        }
      />

      <TransactionDetail
        transaction={toJsonSafe(transaction)}
        history={toJsonSafe(history)}
        tellers={tellers}
        channels={channels}
        proofs={toJsonSafe(proofs)}
        notices={toJsonSafe(notices) as never}
        parts={parts ? toJsonSafe(parts) : null}
        paired={paired ? toJsonSafe(paired) : null}
        permissions={session.user.permissions}
        tracking={
          TRACKED_TYPES.includes(transaction.type as never) &&
          transaction.status !== 'REVERSED' &&
          ['usdt.counter.use', 'usdt.withdrawal.use', 'exchange.transaction.viewAll'].some((key) => session.user.permissions.includes(key)) &&
          (transaction.createdById === session.user.id || session.user.permissions.includes('exchange.transaction.viewAll')) &&
          (await trackingOn())
        }
      />
    </div>
  );
}
