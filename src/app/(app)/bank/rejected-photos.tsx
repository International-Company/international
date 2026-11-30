'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ImageOff, Trash2 } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { formatDateTime } from '@/i18n/format';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { useToast } from '@/ui/overlay';
import { Button } from '@/ui/primitives';

interface Rejected {
  id: string;
  mediaId: string;
  verdict: 'FAILED' | 'NOT_A_RECEIPT' | 'OTHER_TRANSFER' | 'OVER_AMOUNT' | 'DUP_REFERENCE';
  reason: string | null;
  account: string | null;
  amount: string | null;
  reference: string | null;
  senderName: string | null;
  createdAt: string;
}

/**
 * The photos sent in reply to this transfer that the bot did not take as its
 * receipt — with why — so nothing is turned away unseen: each opened, and
 * taken after all by a person who looked, or put aside.
 */
export function RejectedPhotos({
  kind,
  id,
  version,
  onView,
  onTaken,
}: {
  kind: 'deal' | 'request' | 'tiktok';
  id: string;
  version: number;
  onView: (url: string) => void;
  onTaken: () => void;
}) {
  const { t, locale } = useLocale();
  const toast = useToast();
  const [rows, setRows] = useState<Rejected[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<Rejected[]>(`/api/bank/receipts/rejected?kind=${kind}&id=${encodeURIComponent(id)}`)
      .then(setRows)
      .catch(() => setRows([]));
  }, [kind, id]);
  useEffect(load, [load, version]);

  const decide = async (row: Rejected, action: 'ACCEPT' | 'DISMISS') => {
    setBusy(row.id);
    try {
      await api.post('/api/bank/receipts/rejected', { id: row.id, action });
      if (action === 'ACCEPT') {
        toast.success(t('bankDesk.rejected.taken'));
        onTaken();
      }
      load();
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setBusy(null);
    }
  };

  if (rows.length === 0) return null;
  return (
    <div className="space-y-2 rounded-xl bg-warning-subtle/60 p-3 ring-1 ring-warning/30">
      <div className="flex items-center gap-2 text-sm font-bold text-warning-text">
        <ImageOff className="size-4" />
        {t('bankDesk.rejected.title', { count: rows.length })}
      </div>
      <p className="text-xs text-content-secondary">{t('bankDesk.rejected.hint')}</p>
      <div className="space-y-2">
        {rows.map((row) => {
          const url = `/api/bank/groups/media/${row.mediaId}`;
          return (
            <div key={row.id} className="flex gap-3 rounded-lg bg-surface p-2 ring-1 ring-border-subtle">
              <button type="button" onClick={() => onView(url)} className="shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt="" className="size-16 rounded-md object-cover ring-1 ring-border-subtle" />
              </button>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-xs font-bold text-warning-text">
                  {t(`bankDesk.rejected.verdict.${row.verdict}` as never)}
                </div>
                {row.reason && <div className="text-xs text-content-secondary">{row.reason}</div>}
                <div className="text-[11px] text-content-tertiary">
                  {[row.senderName, formatDateTime(row.createdAt, locale)].filter(Boolean).join(' · ')}
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <Button size="sm" onClick={() => decide(row, 'ACCEPT')} loading={busy === row.id}>
                    <CheckCircle2 className="size-4" />
                    {t('bankDesk.rejected.accept')}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => decide(row, 'DISMISS')} disabled={busy === row.id}>
                    <Trash2 className="size-4" />
                    {t('bankDesk.rejected.dismiss')}
                  </Button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
