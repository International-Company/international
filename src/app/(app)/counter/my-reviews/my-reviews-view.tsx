'use client';

import { useCallback, useEffect, useState } from 'react';
import { ClipboardCheck, MessageSquareWarning, Send } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { formatDateTime } from '@/i18n/format';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Money } from '@/ui/display';
import { Badge, Button, EmptyState, Skeleton } from '@/ui/primitives';
import { Textarea } from '@/ui/form';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';

export interface NoteRow {
  id: string;
  status: 'FLAGGED' | 'ANSWERED' | 'CLOSED' | 'OK';
  note: string | null;
  reply: string | null;
  reasons: string[];
  reviewedBy: string;
  teller: string;
  reviewedAt: string;
  repliedAt: string | null;
  deal: {
    id: string;
    reference: string;
    type: string;
    createdAt: string;
    fromCurrency: string;
    fromAmount: string;
    toCurrency: string;
    toAmount: string;
  } | null;
}

export const STATUS_TONE = { OK: 'success', FLAGGED: 'warning', ANSWERED: 'primary', CLOSED: 'neutral' } as const;

/** The deal a note is about, in one line: reference, when, what changed hands. */
export function DealLine({ deal }: { deal: NonNullable<NoteRow['deal']> }) {
  const { locale } = useLocale();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="font-mono text-xs font-bold" dir="ltr">{deal.reference}</span>
      <span className="text-xs text-content-tertiary">{formatDateTime(deal.createdAt, locale)}</span>
      <span className="font-semibold">
        <Money value={deal.fromAmount} currency={deal.fromCurrency} /> ← <Money value={deal.toAmount} currency={deal.toCurrency} />
      </span>
    </div>
  );
}

export function MyReviewsView() {
  const { t, locale } = useLocale();
  const toast = useToast();
  const [notes, setNotes] = useState<NoteRow[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(() => {
    api
      .get<{ notes: NoteRow[] | null }>('/api/internal-audit/mine?notes=1')
      .then((mine) => setNotes(mine.notes ?? []))
      .catch(() => setNotes([]));
  }, []);
  useEffect(load, [load]);

  const failure = (cause: unknown) =>
    toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));

  const send = async (id: string) => {
    const text = (drafts[id] ?? '').trim();
    if (!text) return;
    setBusy(id);
    try {
      await api.post(`/api/internal-audit/review/${id}/reply`, { text });
      setDrafts((current) => ({ ...current, [id]: '' }));
      load();
      window.dispatchEvent(new Event('ifms:audit-refresh'));
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };

  const countNow = async () => {
    setStarting(true);
    try {
      await api.post('/api/internal-audit/mine', {});
      window.dispatchEvent(new Event('ifms:audit-refresh'));
    } catch (cause) {
      failure(cause);
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button variant="secondary" onClick={countNow} loading={starting}>
          <ClipboardCheck className="size-4" />
          {t('internalAudit.startOwn')}
        </Button>
      </div>

      {!notes ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : notes.length === 0 ? (
        <EmptyState title={t('internalAudit.noMine')} />
      ) : (
        <div className="space-y-3">
          {notes.map((row, index) => (
            <article
              key={row.id}
              style={{ animationDelay: `${index * 60}ms` }}
              className={cn('perf-rise space-y-3 rounded-2xl bg-surface p-4 ring-1', row.status === 'FLAGGED' ? 'ring-warning/50' : 'ring-border-subtle')}
            >
              <div className="flex flex-wrap items-center gap-2">
                <MessageSquareWarning className={cn('size-5', row.status === 'FLAGGED' ? 'text-warning-text' : 'text-content-tertiary')} />
                <Badge tone={STATUS_TONE[row.status]}>{t(`internalAudit.status.${row.status}` as never)}</Badge>
                <span className="text-xs text-content-tertiary">
                  {t('internalAudit.by').replace('{who}', row.reviewedBy)} · {formatDateTime(row.reviewedAt, locale)}
                </span>
              </div>
              {row.deal && <DealLine deal={row.deal} />}
              <p className="rounded-xl bg-warning-subtle px-3 py-2 text-sm font-semibold text-warning-text">{row.note}</p>
              {row.reply && (
                <div className="rounded-xl bg-surface-sunken px-3 py-2 text-sm">
                  <span className="text-xs font-bold text-content-tertiary">{t('internalAudit.yourReply')}: </span>
                  {row.reply}
                </div>
              )}
              {row.status !== 'CLOSED' && (
                <div className="flex gap-2">
                  <Textarea
                    rows={2}
                    value={drafts[row.id] ?? ''}
                    onChange={(event) => setDrafts((current) => ({ ...current, [row.id]: event.target.value }))}
                    placeholder={t('internalAudit.replyPlaceholder')}
                  />
                  <Button onClick={() => send(row.id)} loading={busy === row.id} disabled={!(drafts[row.id] ?? '').trim()}>
                    <Send className="size-4" />
                    {t('internalAudit.sendReply')}
                  </Button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
