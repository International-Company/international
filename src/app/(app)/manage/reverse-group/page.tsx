import type { Metadata } from 'next';
import { requirePagePermission } from '@/modules/auth/context';
import * as settings from '@/modules/settings/settings.service';
import { REVERSE_WORDS_SETTING } from '@/modules/bank/reverse-group.service';
import { parseWords } from '@/modules/bank/reverse-words';
import { transferChannels } from '@/modules/exchange/machine.service';
import { parseRoutes } from '@/modules/whatsapp/group-routes';
import { PageHeader } from '@/ui/primitives';
import { ReverseGroupView } from './reverse-group-view';

export const metadata: Metadata = { title: 'Reverse movements' };
export const dynamic = 'force-dynamic';

export default async function ReverseGroupPage() {
  const session = await requirePagePermission('settings.view');
  const group = parseRoutes(await settings.getString('whatsapp.groupRoutes')).REVERSE_MOVES ?? null;

  return (
    <div className="space-y-4">
      <PageHeader title="الحركات العكسية" description="المجموعة التي يُحسب فيها رصيد الذهب، وما يفهمه البوت مما يُكتب فيها." />
      <ReverseGroupView
        group={group}
        words={parseWords(await settings.get(REVERSE_WORDS_SETTING))}
        channels={await transferChannels()}
        canManage={session.user.permissions.includes('settings.manage')}
      />
    </div>
  );
}
