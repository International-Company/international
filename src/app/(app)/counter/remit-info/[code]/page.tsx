import type { Metadata } from 'next';
import { requirePageAnyPermission } from '@/modules/auth/context';
import { CountryView } from './country-view';

export const metadata: Metadata = { title: 'استعلام الحوالات' };
export const dynamic = 'force-dynamic';

/** One country: its rates, the calculator, its ways of sending and receiving, and what to know. */
export default async function RemitInfoCountryPage({ params }: { params: Promise<{ code: string }> }) {
  const session = await requirePageAnyPermission('exchange.remittance.use', 'exchange.rate.view', 'exchange.rate.manage', 'inquiry.desk');
  const { code } = await params;
  return <CountryView code={code.toUpperCase()} manager={session.user.permissions.includes('exchange.rate.manage')} />;
}
