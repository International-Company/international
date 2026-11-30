'use client';

import { useEffect, useState } from 'react';
import { BarChart3, Brain, ClipboardList, Fingerprint, MessagesSquare, ShieldCheck, UserRound } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { cn } from '@/ui/utils';
import { ReviewTab } from './review-tab';
import { CountsTab } from './counts-tab';
import { IntegrityTab } from './integrity-tab';
import { NotesTab } from './notes-tab';
import { SmartTab } from './smart-tab';
import { MonthlyTab } from './monthly-tab';
import { ProfilesTab } from './profiles-tab';
import { thisMonth } from './month-shared';

type Tab = 'smart' | 'monthly' | 'profiles' | 'review' | 'counts' | 'integrity' | 'notes';

const TABS: { key: Tab; icon: typeof ShieldCheck }[] = [
  { key: 'smart', icon: Brain },
  { key: 'monthly', icon: BarChart3 },
  { key: 'profiles', icon: UserRound },
  { key: 'review', icon: ShieldCheck },
  { key: 'counts', icon: ClipboardList },
  { key: 'integrity', icon: Fingerprint },
  { key: 'notes', icon: MessagesSquare },
];

export function AuditView() {
  const { t } = useLocale();
  const [tab, setTab] = useState<Tab>('smart');
  /** The month the reports and the files show, shared between them. */
  const [month, setMonth] = useState(thisMonth);
  const [teller, setTeller] = useState<string | null>(null);

  // Opened on a tab by a link: a blind count's alert opens the counts.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    if (TABS.some((entry) => entry.key === asked)) setTab(asked as Tab);
  }, []);

  const content =
    tab === 'smart' ? (
      <SmartTab />
    ) : tab === 'monthly' ? (
      <MonthlyTab
        month={month}
        onMonth={setMonth}
        onOpenTeller={(id) => {
          setTeller(id);
          setTab('profiles');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
    ) : tab === 'profiles' ? (
      <ProfilesTab month={month} onMonth={setMonth} teller={teller} onTeller={setTeller} />
    ) : tab === 'review' ? (
      <ReviewTab />
    ) : tab === 'counts' ? (
      <CountsTab />
    ) : tab === 'integrity' ? (
      <IntegrityTab />
    ) : (
      <NotesTab />
    );

  return (
    <div className="space-y-4">
      <div className="inline-flex max-w-full overflow-x-auto rounded-xl bg-surface-sunken p-1 [scrollbar-width:none]" role="tablist">
        {TABS.map(({ key, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm font-semibold transition-all sm:px-4',
              tab === key ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
            )}
          >
            <Icon className="size-4" />
            {t(`internalAudit.tabs.${key}` as never)}
          </button>
        ))}
      </div>
      {content}
    </div>
  );
}
