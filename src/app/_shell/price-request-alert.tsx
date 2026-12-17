'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Star } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Money, Rate } from '@/ui/display';
import { useToast } from '@/ui/overlay';
import { Badge, Button } from '@/ui/primitives';
import { ring } from './usdt-arrivals';

interface Asked {
  id: string;
  tellerNameEn: string;
  tellerNameAr: string;
  fromCurrency: string;
  toCurrency: string;
  maxFromAmount: string;
  boardPrice: string | null;
  requestedPrice: string | null;
  costPrice: string | null;
  base: string;
  counter: string;
  concession: string;
  aboveCost: boolean | null;
  reason: string | null;
}

/** The customer is standing at the counter: asked often, and while another tab is in front too, so the tone is heard. */
const POLL_MS = 6_000;

/**
 * A teller asking for a special price, put in front of whoever decides it — a
 * card and a tone on any page, answered there. The page of broken prices lists
 * them already, so nothing is shown over it.
 */
export function PriceRequestAlert({ enabled }: { enabled: boolean }) {
  const { t, ln } = useLocale();
  const toast = useToast();
  const pathname = usePathname();
  const onPage = pathname.startsWith('/manage/exceptions');
  const [rows, setRows] = useState<Asked[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const known = useRef<Set<string>>(new Set());

  const read = useCallback(async () => {
    try {
      const data = await api.get<{ pending?: Asked[] }>('/api/exchange/price-exceptions?waiting=1');
      const waiting = data.pending ?? [];
      if (waiting.some((row) => !known.current.has(row.id))) ring();
      known.current = new Set(waiting.map((row) => row.id));
      setRows(waiting);
    } catch {
      // Offline for a moment: the next reading catches up.
    }
  }, []);

  useEffect(() => {
    if (!enabled || onPage) return;
    void read();
    const timer = setInterval(() => void read(), POLL_MS);
    const shown = () => void read();
    document.addEventListener('visibilitychange', shown);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [enabled, onPage, read]);

  if (!enabled || onPage || rows.length === 0) return null;

  const decide = async (row: Asked, approve: boolean) => {
    setBusy(`${row.id}:${approve}`);
    try {
      await api.post('/api/exchange/price-exceptions', { action: 'decide', id: row.id, approve });
      toast.success(t(approve ? 'exception.approved' : 'exception.rejected'));
      setRows((current) => current.filter((entry) => entry.id !== row.id));
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      );
      // Withdrawn by the teller, or answered by another manager meanwhile.
      void read();
    } finally {
      setBusy(null);
    }
  };

  const shown = rows.slice(0, 2);

  return (
    <div className="pointer-events-none fixed bottom-4 start-4 z-[60] flex w-[min(23rem,calc(100vw-2rem))] flex-col gap-2 pb-[env(safe-area-inset-bottom)]">
      {rows.length > shown.length && (
        <Link
          href="/manage/exceptions"
          className="pointer-events-auto self-start rounded-full bg-surface px-3 py-1 text-xs font-semibold text-content shadow-[var(--shadow-lg)] ring-1 ring-border-subtle"
        >
          {t('exception.moreWaiting', { count: rows.length - shown.length })}
        </Link>
      )}
      {shown.map((row) => (
        <div
          key={row.id}
          role="status"
          className="pointer-events-auto overflow-hidden rounded-2xl border-s-4 border-s-warning bg-surface shadow-[var(--shadow-lg)] ring-1 ring-border-subtle animate-in"
        >
          <div className="space-y-2 p-3">
            <div className="flex items-center gap-2">
              <Star className="size-4 shrink-0 text-warning-text" />
              <p className="line-clamp-2 min-w-0 flex-1 text-sm font-semibold text-content">
                {t('exception.asksYou', { name: ln(row, 'tellerName') })}
              </p>
              <Badge tone={row.aboveCost === null ? 'warning' : row.aboveCost ? 'success' : 'danger'}>
                {t(row.aboveCost === null ? 'exception.costUnknown' : row.aboveCost ? 'exception.aboveCost' : 'exception.belowCost')}
              </Badge>
            </div>
            <dl className="grid grid-cols-3 gap-2 rounded-xl bg-surface-sunken/60 px-3 py-2 text-center">
              {(
                [
                  ['exception.board', row.boardPrice],
                  ['exception.asked', row.requestedPrice],
                  ['exception.cost', row.costPrice],
                ] as const
              ).map(([label, price]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-[11px] text-content-tertiary">{t(label)}</dt>
                  <dd className={label === 'exception.asked' ? 'text-base font-extrabold text-content' : 'text-sm font-medium text-content-secondary'}>
                    {price ? <Rate value={price} /> : '—'}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-content-secondary">
              <span className="ltr-content">
                {row.base}/{row.counter}
              </span>
              <span>
                {t('exception.onAmount')} <Money value={row.maxFromAmount} currency={row.fromCurrency} className="font-semibold text-content" />
              </span>
              <span>
                {t('exception.concession')} <Money value={row.concession} currency={row.toCurrency} className="font-semibold text-content" />
              </span>
            </p>
            {row.reason && <p className="line-clamp-2 text-xs text-content-secondary">«{row.reason}»</p>}
          </div>
          <div className="flex gap-2 border-t border-border-subtle bg-surface-sunken/50 px-3 py-2">
            <Button
              size="sm"
              variant="primary"
              className="flex-1"
              loading={busy === `${row.id}:true`}
              disabled={busy !== null}
              onClick={() => void decide(row, true)}
            >
              {t('exception.approve')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="flex-1"
              loading={busy === `${row.id}:false`}
              disabled={busy !== null}
              onClick={() => void decide(row, false)}
            >
              {t('exception.reject')}
            </Button>
            <Link
              href="/manage/exceptions"
              className="inline-flex min-h-8 items-center rounded-[var(--radius-control)] px-2 text-xs font-semibold text-primary-text hover:underline"
            >
              {t('exception.otherPrice')}
            </Link>
          </div>
        </div>
      ))}
    </div>
  );
}
