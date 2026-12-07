import type { Metadata } from 'next';
import { requirePageAnyPermission } from '@/modules/auth/context';
import { RemitInfoGrid } from './remit-info-grid';

export const metadata: Metadata = { title: 'استعلام الحوالات' };
export const dynamic = 'force-dynamic';

/** Every country the office deals with, a box each, found by typing any of its names. */
export default async function RemitInfoPage() {
  const session = await requirePageAnyPermission('exchange.remittance.use', 'exchange.rate.view', 'exchange.rate.manage', 'inquiry.desk');
  return <RemitInfoGrid manager={session.user.permissions.includes('exchange.rate.manage')} />;
}
