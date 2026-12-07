'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CornerUpLeft,
  CornerUpRight,
  Image as ImageIcon,
  MessageSquare,
  Pencil,
  RefreshCw,
  SmilePlus,
  Trash2,
} from 'lucide-react';
import { api } from '@/lib/api-client';
import { EmptyState, Skeleton } from '@/ui/primitives';
import { cn } from '@/ui/utils';
import { clockOf, daysAgo } from './days';

type Show = 'all' | 'marks' | 'messages' | 'failed';

interface Action {
  id: string;
  at: string;
  chat: string;
  group: string | null;
  kind: string;
  detail: string;
  ok: boolean;
  error: string | null;
}

interface Activity {
  totals: Record<Show, number>;
  groups: { id: string; name: string }[];
  actions: Action[];
}

/** Each kind of action as the log names it, with its sign. */
const KINDS: Record<string, { label: string; icon: typeof MessageSquare }> = {
  TEXT: { label: 'رسالة', icon: MessageSquare },
  IMAGE: { label: 'صورة', icon: ImageIcon },
  PASSED: { label: 'توجيه', icon: CornerUpRight },
  PASSED_IMAGE: { label: 'توجيه صورة', icon: CornerUpRight },
  REPLY: { label: 'رد', icon: CornerUpLeft },
  ANSWER: { label: 'رد على رسالة', icon: CornerUpLeft },
  REACT: { label: 'علامة', icon: SmilePlus },
  UNREACT: { label: 'إزالة علامة', icon: SmilePlus },
  EDIT: { label: 'تعديل', icon: Pencil },
  DELETE: { label: 'حذف رسالة', icon: Trash2 },
};

const SHOWS: [Show, string][] = [
  ['all', 'الكل'],
  ['marks', 'العلامات'],
  ['messages', 'الرسائل والردود'],
  ['failed', 'فشلت'],
];

/**
 * سجل النشاط — what the bot did in the groups on a day, newest first: each
 * message, reply and mark, in which group, and whether WhatsApp took it. Today
 * keeps itself up to date.
 */
export function ActivityLog() {
  const [show, setShow] = useState<Show>('all');
  const [day, setDay] = useState(daysAgo(0));
  const [group, setGroup] = useState('');
  const [data, setData] = useState<Activity | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ show, day, ...(group ? { group } : {}) });
      setData(await api.get<Activity>(`/api/bank/bot-activity?${query}`));
    } catch {
      setData((current) => current ?? { totals: { all: 0, marks: 0, messages: 0, failed: 0 }, groups: [], actions: [] });
    } finally {
      setLoading(false);
    }
  }, [show, day, group]);

  useEffect(() => {
    void load();
    if (day !== daysAgo(0)) return;
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => clearInterval(timer);
  }, [load, day]);

  return (
    <section className="perf-rise overflow-hidden rounded-2xl bg-surface ring-1 ring-border-subtle">
      <header className="flex flex-wrap items-center gap-3 border-b border-border-subtle bg-surface-sunken/50 px-5 py-4">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-black">سجل نشاط البوت</h3>
          <p className="mt-0.5 text-xs leading-5 text-content-tertiary">
            كل ما فعله البوت في القروبات: الرسائل والردود والعلامات والتوجيه، وهل قبلها واتساب. يبدأ التسجيل من الآن.
          </p>
        </div>
        <input
          type="date"
          value={day}
          max={daysAgo(0)}
          onChange={(event) => event.target.value && setDay(event.target.value)}
          className="h-9 rounded-lg bg-surface px-2 text-sm ring-1 ring-border-subtle focus:outline-none focus:ring-2 focus:ring-primary"
        />
        <button
          type="button"
          onClick={() => void load()}
          className="grid size-9 place-items-center rounded-lg text-content-secondary ring-1 ring-border-subtle hover:bg-surface"
          aria-label="تحديث"
          title="تحديث"
        >
          <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
        </button>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle px-5 py-3">
        <div className="flex gap-1 overflow-x-auto">
          {SHOWS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setShow(key)}
              className={cn(
                'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-bold transition-colors',
                show === key ? 'bg-primary text-white' : 'bg-surface-sunken text-content-secondary hover:text-content',
              )}
            >
              {label}
              <span
                className={cn(
                  'rounded-full px-1.5 tabular-nums',
                  show === key ? 'bg-white/20' : key === 'failed' && (data?.totals.failed ?? 0) > 0 ? 'bg-danger-subtle text-danger-text' : 'bg-surface',
                )}
              >
                {data?.totals[key] ?? 0}
              </span>
            </button>
          ))}
        </div>
        {(data?.groups.length ?? 0) > 0 && (
          <select
            value={group}
            onChange={(event) => setGroup(event.target.value)}
            className="ms-auto h-8 max-w-[14rem] rounded-lg bg-surface-sunken px-2 text-xs font-bold ring-1 ring-border-subtle focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <option value="">كل القروبات</option>
            {data!.groups.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {data === null ? (
        <div className="space-y-2 p-4">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-12 rounded-xl" />
          ))}
        </div>
      ) : data.actions.length === 0 ? (
        <div className="p-6">
          <EmptyState title={show === 'failed' ? 'لا شيء فشل في هذا اليوم' : 'لا نشاط في هذا اليوم'} />
        </div>
      ) : (
        <ul className="max-h-[36rem] divide-y divide-border-subtle overflow-y-auto">
          {data.actions.map((action) => {
            const kind = KINDS[action.kind] ?? { label: action.kind, icon: MessageSquare };
            const Icon = kind.icon;
            const mark = action.kind === 'REACT' || action.kind === 'UNREACT';
            return (
              <li key={action.id} className={cn('flex items-start gap-3 px-5 py-3', !action.ok && 'bg-danger-subtle/40')}>
                <span className="w-11 shrink-0 pt-0.5 text-[11px] tabular-nums text-content-tertiary ltr-content">{clockOf(action.at)}</span>
                <span
                  className={cn(
                    'grid size-8 shrink-0 place-items-center rounded-lg',
                    action.ok ? 'bg-surface-sunken text-content-secondary' : 'bg-danger-subtle text-danger-text',
                  )}
                >
                  {mark && action.detail ? <span className="text-base leading-none">{action.detail}</span> : <Icon className="size-4" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs">
                    <b className="text-content">{kind.label}</b>
                    <span className="truncate text-content-tertiary">{action.group ?? 'قروب آخر'}</span>
                    {!action.ok && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-danger-subtle px-1.5 text-[10px] font-bold text-danger-text" title={action.error ?? ''}>
                        <AlertTriangle className="size-3" /> لم يُرسل
                      </span>
                    )}
                  </div>
                  {!mark && action.detail && <p className="mt-0.5 line-clamp-2 text-xs text-content-secondary">{action.detail}</p>}
                  {!action.ok && action.error && <p className="mt-0.5 line-clamp-1 text-[11px] text-danger-text">{action.error}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
