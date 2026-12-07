import type { Metadata } from 'next';
import { requirePagePermission } from '@/modules/auth/context';
import { InquiryDesk } from './inquiry-desk';

export const metadata: Metadata = { title: 'مكتب الاستعلامات' };
export const dynamic = 'force-dynamic';

export default async function InquiryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; customer?: string }>;
}) {
  const session = await requirePagePermission('inquiry.desk');
  const { q, customer } = await searchParams;
  const permissions = session.user.permissions;
  return (
    <InquiryDesk
      initialQuery={q ?? ''}
      initialCustomer={customer ?? null}
      canWhatsapp={permissions.includes('customers.whatsapp')}
      canCreate={permissions.includes('customers.create')}
      canEdit={permissions.includes('customers.update')}
    />
  );
}
