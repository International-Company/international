import type { Metadata } from 'next';
import { BANK_LOG } from '@/core/security/inquiry';
import { getTranslator } from '@/i18n/server';
import { requirePagePermission } from '@/modules/auth/context';
import { PageHeader } from '@/ui/primitives';
import { BankLogView } from './bank-log-view';

export const metadata: Metadata = { title: 'Bank log' };
export const dynamic = 'force-dynamic';

/** The transfers the bank desk carried out, to be read and not touched: the inquiries desk's. */
export default async function BankLogPage() {
  await requirePagePermission(BANK_LOG);
  const { t } = await getTranslator();
  return (
    <div className="space-y-4">
      <PageHeader title={t('inquiryBank.title')} description={t('inquiryBank.subtitle')} />
      <BankLogView />
    </div>
  );
}
