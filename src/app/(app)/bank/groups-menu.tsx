'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Users } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { Money } from '@/ui/display';
import { cn } from '@/ui/utils';

export interface GroupFigure {
  name: string;
  /** Passed on to it and not sent yet. */
  count: number;
  /** What those come to, by currency, the largest first. */
  sums: { currency: string; amount: string }[];
  /** Sent through it in the days shown. */
  done: number;
}

/**
 * The groups transfers are passed on to, as a menu over the desk's list: each
 * with how many it holds not yet sent and what they come to, a bar for its
 * share, and a tap to show only its transfers.
 */
export function GroupsMenu({
  groups,
  value,
  onChange,
}: {
  groups: GroupFigure[];
  value: string | null;
  onChange: (group: string | null) => void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const most = Math.max(1, ...groups.map((group) => group.count));
  const picked = groups.find((group) => group.name === value) ?? null;

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className={cn(
          'inline-flex h-10 max-w-[16rem] items-center gap-2 rounded-xl px-3 text-sm font-semibold ring-1 transition-colors',
          value ? 'bg-primary-subtle text-primary-text ring-primary/30' : 'bg-surface-sunken text-content ring-border-subtle hover:ring-primary/40',
        )}
      >
        <Users className="size-4 shrink-0" />
        <span className="truncate">{picked ? picked.name : t('bankGroups.title')}</span>
        {total > 0 && !value && (
          <span className="rounded-full bg-primary px-1.5 text-[11px] font-bold tabular-nums text-white">{total}</span>
        )}
        <ChevronDown className={cn('size-4 shrink-0 opacity-60 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="absolute end-0 top-12 z-30 w-[22rem] max-w-[calc(100vw-2rem)] origin-top animate-[menu-in_140ms_ease-out] overflow-hidden rounded-2xl bg-surface shadow-[0_18px_48px_-12px_rgb(15_23_42/0.35)] ring-1 ring-border-subtle">
          <style>{'@keyframes menu-in{from{opacity:0;transform:translateY(-4px) scale(.98)}to{opacity:1;transform:none}}'}</style>
          <div className="flex items-center justify-between border-b border-border-subtle px-4 py-2.5">
            <span className="text-sm font-bold text-content">{t('bankGroups.title')}</span>
            <span className="text-[11px] text-content-tertiary">{t('bankGroups.waitingTotal', { count: total })}</span>
          </div>

          <ul className="max-h-[22rem] overflow-y-auto p-1.5">
            <li>
              <button
                type="button"
                onClick={() => {
                  onChange(null);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full items-center gap-2 rounded-xl px-3 py-2 text-start text-sm hover:bg-surface-sunken',
                  !value && 'bg-primary-subtle/60 font-semibold text-primary-text',
                )}
              >
                <span className="flex-1">{t('bankGroups.all')}</span>
                {!value && <Check className="size-4" />}
              </button>
            </li>
            {groups.length === 0 ? (
              <li className="px-3 py-6 text-center text-xs text-content-tertiary">{t('bankGroups.none')}</li>
            ) : (
              groups.map((group) => {
                const chosen = group.name === value;
                return (
                  <li key={group.name}>
                    <button
                      type="button"
                      onClick={() => {
                        onChange(chosen ? null : group.name);
                        setOpen(false);
                      }}
                      className={cn(
                        'group w-full rounded-xl px-3 py-2.5 text-start transition-colors hover:bg-surface-sunken',
                        chosen && 'bg-primary-subtle/60 ring-1 ring-primary/30',
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={cn(
                            'flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                            group.count > 0 ? 'bg-primary text-white' : 'bg-surface-sunken text-content-tertiary',
                          )}
                        >
                          {group.count}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-content">{group.name}</span>
                          <span className="block text-[11px] text-content-tertiary">
                            {group.count > 0 ? t('bankGroups.waiting', { count: group.count }) : t('bankGroups.empty')}
                            {group.done > 0 && ` · ${t('bankGroups.done', { count: group.done })}`}
                          </span>
                        </span>
                        <span className="shrink-0 text-end">
                          {group.sums.length === 0 ? (
                            <span className="text-xs text-content-tertiary">—</span>
                          ) : (
                            group.sums.slice(0, 2).map((sum) => (
                              <span key={sum.currency} className="block text-sm font-bold tabular-nums text-content">
                                <Money value={sum.amount} currency={sum.currency} />
                              </span>
                            ))
                          )}
                        </span>
                        {chosen && <Check className="size-4 shrink-0 text-primary" />}
                      </span>
                      <span className="mt-2 block h-1 overflow-hidden rounded-full bg-surface-sunken">
                        <span
                          className="block h-full rounded-full bg-primary transition-all duration-500"
                          style={{ width: `${Math.round((group.count / most) * 100)}%` }}
                        />
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
