'use client';

import { useEffect, useState } from 'react';
import { Fingerprint, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { Money } from '@/ui/display';
import { EmptyState, Skeleton } from '@/ui/primitives';
import { cn } from '@/ui/utils';

type Level = 'CLEAN' | 'WATCH' | 'RISK';

interface Row {
  id: string;
  name: string;
  deals: number;
  shortages: number;
  shortSums: { currency: string; amount: string }[];
  surpluses: number;
  blindCounts: number;
  blindDiffs: number;
  ownReversals: number;
  reversedAfterCash: number;
  priceExceptions: number;
  notes: number;
  unanswered: number;
  warnings: string[];
  level: Level;
}

const PERIODS = [30, 90, 365] as const;

const LEVEL_STYLE: Record<Level, { ring: string; chip: string; icon: typeof ShieldCheck }> = {
  CLEAN: { ring: 'ring-border-subtle', chip: 'bg-success-subtle text-success-text', icon: ShieldCheck },
  WATCH: { ring: 'ring-warning/50', chip: 'bg-warning-subtle text-warning-text', icon: ShieldQuestion },
  RISK: { ring: 'ring-danger/60', chip: 'bg-danger-subtle text-danger-text', icon: ShieldAlert },
};

export function IntegrityTab() {
  const { t } = useLocale();
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const [data, setData] = useState<{ atLeast: number; rows: Row[] } | null>(null);

  useEffect(() => {
    let live = true;
    setData(null);
    api
      .get<{ atLeast: number; rows: Row[] }>(`/api/internal-audit/integrity?days=${days}`)
      .then((found) => live && setData(found))
      .catch(() => live && setData({ atLeast: 3, rows: [] }));
    return () => {
      live = false;
    };
  }, [days]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Fingerprint className="size-5 text-primary-text" />
        <div className="inline-flex rounded-xl bg-surface-sunken p-1">
          {PERIODS.map((period) => (
            <button
              key={period}
              type="button"
              onClick={() => setDays(period)}
              aria-pressed={days === period}
              className={cn(
                'h-8 rounded-lg px-3 text-sm font-semibold',
                days === period ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary',
              )}
            >
              {t(`internalAudit.period.${period}` as never)}
            </button>
          ))}
        </div>
        {data && <span className="ms-auto text-xs text-content-tertiary">{t('internalAudit.patternRule').replace('{count}', String(data.atLeast))}</span>}
      </div>

      {!data ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-56 rounded-2xl" />
          ))}
        </div>
      ) : data.rows.length === 0 ? (
        <EmptyState title={t('internalAudit.noRecord')} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.rows.map((row, index) => {
            const style = LEVEL_STYLE[row.level];
            const Icon = style.icon;
            const figures: [string, number, boolean][] = [
              [t('internalAudit.figure.deals'), row.deals, false],
              [t('internalAudit.figure.shortages'), row.shortages, row.warnings.includes('SHORTAGES')],
              [t('internalAudit.figure.surpluses'), row.surpluses, false],
              [t('internalAudit.figure.blind'), row.blindDiffs, row.warnings.includes('BLIND_DIFFS')],
              [t('internalAudit.figure.reversedAfterCash'), row.reversedAfterCash, row.warnings.includes('REVERSED_AFTER_CASH')],
              [t('internalAudit.figure.ownReversals'), row.ownReversals, false],
              [t('internalAudit.figure.priceExceptions'), row.priceExceptions, false],
              [t('internalAudit.figure.notes'), row.notes, row.warnings.includes('NOTES')],
            ];
            return (
              <article
                key={row.id}
                style={{ animationDelay: `${Math.min(index, 10) * 60}ms` }}
                className={cn('perf-rise space-y-3 rounded-2xl bg-surface p-4 ring-1', style.ring)}
              >
                <div className="flex items-center gap-2">
                  <span className={cn('grid size-10 place-items-center rounded-xl', style.chip)}>
                    <Icon className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold">{row.name}</div>
                    <div className={cn('text-xs font-bold', style.chip.split(' ')[1])}>{t(`internalAudit.level.${row.level}` as never)}</div>
                  </div>
                </div>
                {row.warnings.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {row.warnings.map((warning) => (
                      <span key={warning} className="rounded-lg bg-danger-subtle px-2 py-0.5 text-[11px] font-bold text-danger-text">
                        {t(`internalAudit.warning.${warning}` as never)}
                      </span>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-1.5">
                  {figures.map(([label, value, hot]) => (
                    <div key={label} className={cn('flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs', hot ? 'bg-danger-subtle text-danger-text' : 'bg-surface-sunken')}>
                      <span>{label}</span>
                      <span className="font-black tabular-nums">{value}</span>
                    </div>
                  ))}
                </div>
                {row.shortSums.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 text-xs text-danger-text">
                    <span className="font-semibold">{t('internalAudit.shortTotal')}</span>
                    {row.shortSums.map((sum) => (
                      <Money key={sum.currency} value={sum.amount} currency={sum.currency} />
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
