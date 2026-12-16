'use client';

import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { writeRate } from '@/lib/rate-draft';
import { DateText } from '@/ui/display';
import { Dialog } from '@/ui/overlay';
import { Badge, Button, EmptyState, Skeleton } from '@/ui/primitives';
import type { HistoryRow } from './types';

/** Every price a pair has had, what each replaced, and a way back to one of them. */
export function PairHistory({
  pair,
  canManage,
  onClose,
  onRestore,
}: {
  pair: { base: string; quote: string } | null;
  canManage: boolean;
  onClose: () => void;
  onRestore: (row: HistoryRow) => void;
}) {
  const { t, ln } = useLocale();
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const base = pair?.base;
  const quote = pair?.quote;

  useEffect(() => {
    if (!base || !quote) return;
    let current = true;
    setRows(null);
    setFailed(false);
    api
      .get<HistoryRow[]>(`/api/exchange/rates?${new URLSearchParams({ history: '1', baseCode: base, quoteCode: quote, limit: '100' })}`)
      .then((found) => current && setRows(found))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [base, quote]);

  return (
    <Dialog open={pair !== null} onClose={onClose} title={t('rates.historyOf', { pair: `${base}/${quote}` })} size="lg">
      {failed ? (
        <p className="py-8 text-center text-sm text-danger-text">{t('errors.generic')}</p>
      ) : !rows ? (
        <div className="space-y-2">
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-14 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title={t('rates.noRates')} />
      ) : (
        <ul className="divide-y divide-border-base">
          {rows.map((row, index) => {
            // The one it took the place of, paid the same way.
            const before = rows.slice(index + 1).find((older) => older.channel === row.channel);
            const live = row.effectiveTo === null;
            return (
              <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-60">
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <Badge tone={row.channel === 'BROKER' ? 'primary' : 'neutral'}>
                      {t(row.channel === 'BROKER' ? 'drawers.broker' : 'drawers.cash')}
                    </Badge>
                    {(['buyRate', 'sellRate'] as const).map((side) => (
                      <span key={side} className="inline-flex items-baseline gap-1.5">
                        <span className="text-xs text-content-secondary">{t(`rates.${side}`)}</span>
                        {before && before[side] !== row[side] && (
                          <span className="text-xs tabular-nums text-content-tertiary line-through">{writeRate(before[side])}</span>
                        )}
                        <span className="font-bold tabular-nums text-content">{writeRate(row[side])}</span>
                      </span>
                    ))}
                    {live && <Badge tone="success">{t('rates.live')}</Badge>}
                  </p>
                  <p className="mt-1 text-xs text-content-tertiary">
                    <DateText value={row.effectiveFrom} withTime />
                    {row.createdBy && ` · ${ln(row.createdBy, 'fullName')}`}
                    {row.note && ` · ${row.note}`}
                  </p>
                </div>
                {canManage && !live && (
                  <Button variant="secondary" size="sm" icon={<RotateCcw />} onClick={() => onRestore(row)}>
                    {t('rates.restore')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
