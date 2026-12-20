import type { Metadata } from 'next';
import { requirePagePermission } from '@/modules/auth/context';
import { groupReportPage } from '@/modules/usdt/group-report.service';
import { PageHeader } from '@/ui/primitives';
import { UsdtGroupView } from './usdt-group-view';

export const metadata: Metadata = { title: 'USDT receipts group' };
export const dynamic = 'force-dynamic';

export default async function UsdtGroupPage() {
  const session = await requirePagePermission('settings.view');
  return (
    <div className="space-y-4">
      <PageHeader
        title="مجموعة استلام اليواس"
        description="في نهاية كل يوم يرسل البوت إلى المجموعة إجمالي ما وصل على كل عنوان باسمه، ثم الإجمالي العام."
      />
      <UsdtGroupView {...await groupReportPage()} canManage={session.user.permissions.includes('settings.manage')} />
    </div>
  );
}
