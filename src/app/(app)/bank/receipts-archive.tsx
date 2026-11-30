'use client';

import { useEffect, useRef, useState } from 'react';
import { Copy, Images, Search, Users, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { formatDateTime } from '@/i18n/format';
import { api } from '@/lib/api-client';
import { EmptyState, Skeleton } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import { Lightbox } from '../manage/inbox/chat-ui';

interface Item {
  id: string;
  kind: 'deal' | 'request' | 'tiktok';
  refId: string;
  at: string;
  url: string;
  fromGroup: boolean;
  transfer: { reference: string | null; name: string | null; account: string | null; amount: string; currency: string; bank: string | null };
  read: { amount: string | null; account: string | null; reference: string | null };
}

const PERIODS = [1, 7, 30, 90] as const;
const UNIT: Record<string, string> = { ILS: '₪', USD: '$', JOD: 'JD', EUR: '€' };

/**
 * إشعارات بنك — the receipts every transfer carries, together, newest first:
 * searched by a name, an account, a sum or a number, and opened full size.
 * Only for looking: nothing here changes a transfer or what the bot does.
 */
export function ReceiptsArchive() {
  const { t, locale } = useLocale();
  const toast = useToast();
  const [days, setDays] = useState<(typeof PERIODS)[number]>(7);
  const [query, setQuery] = useState('');
  const [asked, setAsked] = useState('');
  const [data, setData] = useState<{ total: number; items: Item[] } | null>(null);
  const [limit, setLimit] = useState(60);
  const [viewing, setViewing] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // What is typed is asked for once the typing stops.
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setAsked(query.trim());
      setLimit(60);
    }, 350);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [query]);

  useEffect(() => {
    let live = true;
    // Looking for one: the whole quarter, whatever period is shown.
    const span = asked ? Math.max(days, 90) : days;
    api
      .get<{ total: number; items: Item[] }>(
        `/api/bank/receipts/archive?days=${span}&limit=${limit}${asked ? `&q=${encodeURIComponent(asked)}` : ''}`,
      )
      .then((found) => live && setData(found))
      .catch(() => live && setData({ total: 0, items: [] }));
    return () => {
      live = false;
    };
  }, [days, asked, limit]);

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => toast.success(t('bankArchive.copied')),
      () => undefined,
    );
  };

  return (
    <div className="space-y-4">
      {/* --- Search and period --- */}
      <section className="perf-rise rounded-2xl bg-gradient-to-l from-[#0b2a6f] via-[#1e40af] to-[#2563eb] p-4 text-white shadow-[var(--shadow-md)]">
        <div className="flex flex-wrap items-center gap-3">
          <Images className="size-6 shrink-0" />
          <div className="min-w-0 flex-1">
            <h2 className="font-black">{t('bankArchive.title')}</h2>
            <p className="text-xs text-white/75">{t('bankArchive.subtitle')}</p>
          </div>
          <div className="flex w-full rounded-xl bg-white/10 p-1 ring-1 ring-white/15 sm:w-auto" role="tablist">
            {PERIODS.map((period) => (
              <button
                key={period}
                type="button"
                role="tab"
                aria-selected={days === period}
                onClick={() => {
                  setDays(period);
                  setLimit(60);
                }}
                className={cn(
                  'h-8 flex-1 rounded-lg px-3 text-sm font-semibold sm:flex-none',
                  days === period ? 'bg-white text-[#1e40af] shadow' : 'text-white/80 hover:text-white',
                )}
              >
                {t(`bankArchive.period.${period}` as never)}
              </button>
            ))}
          </div>
        </div>
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-content-tertiary" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('bankArchive.search')}
            className="h-11 w-full rounded-xl bg-white ps-9 pe-9 text-sm text-gray-900 outline-none ring-1 ring-white/30 focus:ring-2 focus:ring-white"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('common.cancel')}
              className="absolute end-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-lg text-gray-500 hover:bg-gray-100"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
        {data && (
          <p className="mt-2 text-xs text-white/75">
            {asked ? t('bankArchive.found', { count: data.total }) : t('bankArchive.count', { count: data.total })}
          </p>
        )}
      </section>

      {/* --- The receipts --- */}
      {!data ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 10 }, (_, index) => (
            <Skeleton key={index} className="h-72 rounded-2xl" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState title={asked ? t('bankArchive.noMatch') : t('bankArchive.empty')} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {data.items.map((item, index) => {
              const unit = UNIT[item.transfer.currency] ?? item.transfer.currency;
              const differs = item.read.amount !== null && Math.abs(Number(item.read.amount) - Number(item.transfer.amount)) >= 1;
              return (
                <article
                  key={`${item.kind}:${item.id}`}
                  style={{ animationDelay: `${Math.min(index, 15) * 30}ms` }}
                  className="perf-rise overflow-hidden rounded-2xl bg-surface ring-1 ring-border-subtle transition-shadow hover:shadow-[var(--shadow-md)]"
                >
                  <button type="button" onClick={() => setViewing(item.url)} className="relative block w-full bg-surface-sunken">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.url} alt="" loading="lazy" className="h-44 w-full object-cover object-top" />
                    {item.fromGroup && (
                      <span className="absolute bottom-1.5 start-1.5 inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-white">
                        <Users className="size-3" />
                        {t('bankArchive.fromGroup')}
                      </span>
                    )}
                  </button>
                  <div className="space-y-1 p-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-base font-black tabular-nums" dir="ltr">
                        {Number(item.transfer.amount).toLocaleString('en-US')} {unit}
                      </span>
                      {item.transfer.bank && <span className="truncate text-[11px] text-content-tertiary">{item.transfer.bank}</span>}
                    </div>
                    {differs && (
                      <div className="text-[11px] font-semibold text-warning-text">
                        {t('bankArchive.readAs', { amount: Number(item.read.amount).toLocaleString('en-US') })}
                      </div>
                    )}
                    {item.transfer.name && <div className="truncate text-sm font-semibold">{item.transfer.name}</div>}
                    {item.transfer.account && (
                      <button
                        type="button"
                        onClick={() => copy(item.transfer.account!)}
                        className="flex w-full items-center gap-1 text-start font-mono text-xs text-content-secondary hover:text-content"
                        dir="ltr"
                      >
                        <Copy className="size-3 shrink-0" />
                        <span className="truncate">{item.transfer.account}</span>
                      </button>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 text-[10.5px] text-content-tertiary">
                      <span>{formatDateTime(item.at, locale)}</span>
                      {item.transfer.reference && <span className="font-mono" dir="ltr">{item.transfer.reference}</span>}
                      {item.read.reference && (
                        <span className="font-mono" dir="ltr" title={t('bankArchive.receiptNumber')}>
                          #{item.read.reference}
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {data.total > data.items.length && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setLimit((value) => Math.min(value + 60, 200))}
                disabled={limit >= 200}
                className="h-10 rounded-xl px-5 text-sm font-semibold ring-1 ring-border-subtle hover:bg-surface-sunken disabled:opacity-50"
              >
                {limit >= 200 ? t('bankArchive.narrow') : t('bankArchive.more', { count: data.total - data.items.length })}
              </button>
            </div>
          )}
        </>
      )}

      <Lightbox src={viewing} onClose={() => setViewing(null)} label={t('bankArchive.title')} />
    </div>
  );
}
