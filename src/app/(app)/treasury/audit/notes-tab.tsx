'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCheck } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { formatDateTime } from '@/i18n/format';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Badge, Button, EmptyState, Skeleton } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import { DealLine, STATUS_TONE, type NoteRow } from '../../counter/my-reviews/my-reviews-view';

/** Notes still open: waiting for the teller, then answered and waiting to be closed. */
export function NotesTab() {
  const { t, locale } = useLocale();
  const toast = useToast();
  const [rows, setRows] = useState<NoteRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api.get<NoteRow[]>('/api/internal-audit/notes').then(setRows).catch(() => setRows([]));
  }, []);
  useEffect(load, [load]);

  const close = async (id: string) => {
    setBusy(id);
    try {
      await api.post(`/api/internal-audit/review/${id}/close`, {});
      load();
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setBusy(null);
    }
  };

  // Answered first: those are the supervisor's to act on.
  const ordered = [...(rows ?? [])].sort((a, b) => (a.status === b.status ? 0 : a.status === 'ANSWERED' ? -1 : 1));

  if (!rows) return <Skeleton className="h-40 rounded-2xl" />;
  if (ordered.length === 0) return <EmptyState title={t('internalAudit.noNotes')} />;
  return (
    <div className="space-y-2">
      {ordered.map((row, index) => (
        <article
          key={row.id}
          style={{ animationDelay: `${Math.min(index, 10) * 50}ms` }}
          className={cn('perf-rise space-y-2 rounded-2xl bg-surface p-4 ring-1', row.status === 'ANSWERED' ? 'ring-primary/40' : 'ring-border-subtle')}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">{row.teller}</span>
            <Badge tone={STATUS_TONE[row.status]}>{t(`internalAudit.status.${row.status}` as never)}</Badge>
            <span className="text-xs text-content-tertiary">
              {t('internalAudit.by').replace('{who}', row.reviewedBy)} · {formatDateTime(row.reviewedAt, locale)}
            </span>
          </div>
          {row.deal && <DealLine deal={row.deal} />}
          <p className="rounded-xl bg-warning-subtle px-3 py-2 text-sm font-semibold text-warning-text">{row.note}</p>
          {row.reply && (
            <p className="rounded-xl bg-primary-subtle px-3 py-2 text-sm text-primary-text">
              <span className="font-bold">{t('internalAudit.reply')}: </span>
              {row.reply}
            </p>
          )}
          {row.status === 'ANSWERED' && (
            <Button size="sm" onClick={() => close(row.id)} loading={busy === row.id}>
              <CheckCheck className="size-4" />
              {t('internalAudit.close')}
            </Button>
          )}
        </article>
      ))}
    </div>
  );
}
