'use client';

import { useEffect, useState } from 'react';
import { Activity, Bot, MessagesSquare, Workflow } from 'lucide-react';
import { cn } from '@/ui/utils';
import { BoardView } from './board-view';
import { BotSettings } from './bot-settings';
import { RemitTrack } from './remit-track';
import { RemitFeed } from './remit-feed';

type Mode = 'work' | 'track' | 'watch' | 'bot';

/**
 * The remittances desk, as the bank desk is laid out: the work itself first,
 * and beside it, a tab away, everything that serves it — each tab the
 * remittances' own of the bank desk's.
 */
export function RemitDesk({ everyone }: { everyone: boolean }) {
  const [mode, setMode] = useState<Mode>('work');
  /** A remittance asked for from another tab: the desk opens on it. */
  const [focus, setFocus] = useState<string | null>(null);

  // Opened on a tab by the link, as the bank desk is.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    if (asked === 'bot' && everyone) setMode('bot');
    else if (asked === 'track' || asked === 'watch') setMode(asked);
  }, [everyone]);

  const tabs: { key: Mode; icon: React.ReactNode; label: string; manager?: boolean }[] = [
    { key: 'work', icon: <Workflow className="size-4" />, label: 'مكتب الاستقبال' },
    { key: 'track', icon: <Activity className="size-4" />, label: 'التتبع' },
    { key: 'watch', icon: <MessagesSquare className="size-4" />, label: 'مراقبة القروبات' },
    { key: 'bot', icon: <Bot className="size-4" />, label: 'بوت الاستقبال', manager: true },
  ];

  return (
    <div className="space-y-3">
      <div className="inline-flex max-w-full overflow-x-auto rounded-xl bg-surface-sunken p-1 [scrollbar-width:none]" role="tablist">
        {tabs
          .filter((tab) => !tab.manager || everyone)
          .map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={mode === tab.key}
              onClick={() => setMode(tab.key)}
              className={cn(
                'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm font-semibold transition-all sm:gap-2 sm:px-4',
                mode === tab.key ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
              )}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
      </div>
      {mode === 'bot' ? (
        <BotSettings inline />
      ) : mode === 'watch' ? (
        <RemitFeed
          onOpen={(id) => {
            setFocus(id);
            setMode('work');
          }}
        />
      ) : mode === 'track' ? (
        <RemitTrack
          onOpen={(id) => {
            setFocus(id);
            setMode('work');
          }}
        />
      ) : (
        <BoardView everyone={everyone} focus={focus} />
      )}
    </div>
  );
}
