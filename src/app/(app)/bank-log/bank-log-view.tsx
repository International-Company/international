'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileImage, History, Loader2, Search, X } from 'lucide-react';
import { formatAmount, formatDateTime } from '@/i18n/format';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { isSum, readLogQuery } from '@/lib/bank-log-search';
import { ANY_DAY, DateRangePicker, keyOf, type DayRange } from '@/ui/date-range-picker';
import { Marked } from '@/ui/marked';
import { Button, Card, EmptyState, Skeleton } from '@/ui/primitives';
import { Lightbox } from '../manage/inbox/chat-ui';

interface Item {
  kind: 'deal' | 'request' | 'tiktok';
  id: string;
  reference: string | null;
  name: string | null;
  account: string | null;
  bank: string | null;
  amount: string;
  currency: string;
  at: string;
  by: string | null;
  /** What was sent, when it was closed short of its sum. */
  sent: string | null;
  receipts: string[];
}

const today = (): DayRange => ({ from: keyOf(new Date()), to: keyOf(new Date()) });

const RECENT_KEY = 'ifms.bankLog.recentSearches';
const readRecent = (): string[] => {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((entry) => typeof entry === 'string') : [];
  } catch {
    return [];
  }
};
const writeRecent = (terms: string[]) => {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(terms));
  } catch {
    // Not kept: the search still runs.
  }
};

/**
 * The transfers carried out, newest first: by day, or looked for by name,
 * account or sum — in every day, unless days are chosen for the search itself.
 */
export function BankLogView() {
  const { t, locale } = useLocale();
  const [days, setDays] = useState<DayRange>(today);
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  /** The days a search is kept to: every day until some are chosen while searching. */
  const [searchDays, setSearchDays] = useState<DayRange>(ANY_DAY);
  const [recent, setRecent] = useState<string[]>([]);
  const wanted = useRef('');
  const keep = useRef<(term: string, found: boolean) => void>(() => undefined);
  /** What the list on the screen answers: another word typed, it is not yet that one's. */
  const [answered, setAnswered] = useState('');
  const [data, setData] = useState<{ items: Item[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const asked = useRef(0);

  useEffect(() => {
    // Emptied, the days' list is back at once, and the next search begins in every day.
    if (!query.trim()) {
      setTerm('');
      setSearchDays(ANY_DAY);
      return;
    }
    const timer = setTimeout(() => setTerm(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => setRecent(readRecent()), []);
  /** Kept once it was meant: Enter, leaving the box, or a receipt opened from what it found. */
  const remember = (meant = query.trim(), found = answered === meant && (data?.items.length ?? 0) > 0) => {
    if (meant.length < 2) return;
    // Its answer not here yet: kept when it comes, and only if it found something.
    wanted.current = found ? '' : meant;
    if (!found) return;
    const next = [meant, ...readRecent().filter((entry) => entry !== meant)].slice(0, 6);
    writeRecent(next);
    setRecent(next);
  };
  keep.current = remember;
  const forget = () => {
    writeRecent([]);
    setRecent([]);
  };

  const load = useCallback(async () => {
    const turn = ++asked.current;
    const params = new URLSearchParams();
    // Every day, when the calendar's range is left open.
    const asking = term ? searchDays : days;
    params.set('from', asking.from ?? '2020-01-01');
    params.set('to', asking.to ?? keyOf(new Date()));
    if (term) params.set('q', term);
    if (term && (asking.from || asking.to)) params.set('within', '1');
    try {
      const found = await api.get<{ items: Item[]; more: boolean }>(`/api/bank-log?${params}`);
      // Only the last asked: a slow answer to what was typed before is not shown over it.
      if (turn !== asked.current) return;
      setData(found);
      setAnswered(term);
      if (term && wanted.current === term) keep.current(term, found.items.length > 0);
      setFailed(false);
    } catch {
      if (turn === asked.current) setFailed(true);
    }
  }, [days, term, searchDays]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const src = (item: Item, file: string) =>
    `/api/bank-log/receipt?kind=${item.kind}&id=${encodeURIComponent(item.id)}&file=${encodeURIComponent(file)}`;

  // What to mark in each cell: the words in names, the numbers in accounts and sums.
  const marks = useMemo(() => {
    const read = readLogQuery(answered);
    return { words: read.words.join(' '), numbers: read.numbers[0]?.join('') ?? '' };
  }, [answered]);
  const searching = query.trim() !== '';
  const looking = searching && query.trim() !== answered && !failed;
  const narrowed = Boolean(searchDays.from || searchDays.to);

  const receipts = (item: Item) =>
    item.receipts.length === 0 ? (
      <span className="text-xs text-content-tertiary">{t('inquiryBank.noReceipt')}</span>
    ) : (
      <span className="flex flex-wrap gap-1.5">
        {item.receipts.map((file, index) => (
          <button
            key={file}
            type="button"
            onClick={() => {
              if (searching) remember();
              setPhoto(src(item, file));
            }}
            className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold text-primary-text ring-1 ring-border-subtle hover:bg-primary-subtle"
          >
            <FileImage className="size-4" />
            {t('inquiryBank.receipt')}
            {item.receipts.length > 1 && ` ${index + 1}`}
          </button>
        ))}
      </span>
    );

  const amount = (item: Item) => (
    <>
      <span className="ltr-content inline-block whitespace-nowrap font-semibold tabular-nums text-content">
        <Marked text={formatAmount(item.amount, locale)} query={isSum(marks.numbers, BigInt(item.amount)) ? marks.numbers : ''} /> {item.currency}
      </span>
      {item.sent && (
        <span className="block whitespace-nowrap text-xs font-medium text-warning-text">
          {t('inquiryBank.partly', { amount: `${formatAmount(item.sent, locale)} ${item.currency}` })}
        </span>
      )}
    </>
  );

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-border-subtle p-3 sm:flex-row sm:items-center">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">{t('inquiryBank.search')}</span>
          {looking ? (
            <Loader2 className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 animate-spin text-content-tertiary" />
          ) : (
            <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-content-tertiary" />
          )}
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                setTerm(query.trim());
                remember();
              } else if (event.key === 'Escape') setQuery('');
            }}
            onBlur={() => remember()}
            maxLength={80}
            enterKeyHint="search"
            placeholder={t('inquiryBank.search')}
            className="h-10 w-full rounded-xl bg-surface-sunken pe-9 ps-9 text-sm text-content outline-none ring-1 ring-border-subtle focus:ring-2 focus:ring-primary"
          />
          {query && (
            <button
              type="button"
              aria-label={t('inquiryBank.clear')}
              onClick={() => setQuery('')}
              className="absolute inset-y-0 end-1 my-auto inline-flex size-8 items-center justify-center rounded-lg text-content-tertiary hover:text-content"
            >
              <X className="size-4" />
            </button>
          )}
        </label>
        <DateRangePicker
          value={searching ? searchDays : days}
          onChange={searching ? setSearchDays : setDays}
          className="h-10"
        />
      </div>
      {!searching && recent.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border-subtle px-3 py-2 text-xs">
          <span className="flex items-center gap-1 text-content-tertiary">
            <History className="size-3.5" />
            {t('inquiryBank.recent')}
          </span>
          {recent.map((entry) => (
            <button
              key={entry}
              type="button"
              onClick={() => setQuery(entry)}
              className="inline-flex min-h-8 max-w-[14rem] items-center rounded-full bg-surface-sunken px-3 font-medium text-content hover:bg-primary-subtle"
            >
              <span className="truncate">{entry}</span>
            </button>
          ))}
          <button type="button" onClick={forget} className="min-h-8 px-2 text-content-tertiary hover:text-content">
            {t('inquiryBank.forget')}
          </button>
        </div>
      )}
      {((searching && answered) || data?.more) && (
        <p className="border-b border-border-subtle bg-surface-sunken px-4 py-2 text-xs text-content-secondary">
          {searching && answered && data && !data.more && `${t('inquiryBank.found', { count: data.items.length })} `}
          {searching && answered && t(narrowed ? 'inquiryBank.theseDays' : 'inquiryBank.everyDay')}{' '}
          {data?.more ? t('inquiryBank.more', { count: data.items.length }) : ''}
        </p>
      )}
      {failed ? (
        <div className="flex flex-col items-center gap-3 px-4 py-12 text-sm text-content-secondary">
          {t('errors.generic')}
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            {t('inquiryBank.again')}
          </Button>
        </div>
      ) : !data ? (
        <div className="space-y-2 p-3">
          {[0, 1, 2, 3].map((row) => (
            <Skeleton key={row} className="h-12 w-full" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState title={t(answered ? 'inquiryBank.notFound' : 'inquiryBank.empty')} />
      ) : (
        <>
          <table className="hidden w-full text-sm lg:table">
            <thead className="bg-surface-sunken text-xs text-content-secondary">
              <tr>
                {(['at', 'name', 'account', 'bank', 'amount', 'by', 'receipt'] as const).map((column) => (
                  <th key={column} className="px-4 py-2.5 text-start font-medium">
                    {t(`inquiryBank.col.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={`${item.kind}:${item.id}`} className="border-t border-border-subtle align-middle">
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-content-secondary">
                    {formatDateTime(item.at, locale)}
                  </td>
                  <td className="px-4 py-3">
                    <Marked text={item.name ?? '—'} query={marks.words} className="font-medium text-content" />
                    {item.reference && (
                      <span className="block text-xs text-content-tertiary">
                        <Marked text={item.reference} query={marks.numbers} className="ltr-content inline-block whitespace-nowrap" />
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Marked
                      text={item.account ?? '—'}
                      query={isSum(marks.numbers, BigInt(item.amount)) ? '' : marks.numbers}
                      className="ltr-content inline-block break-all tabular-nums"
                    />
                  </td>
                  <td className="px-4 py-3 text-content-secondary">{item.bank ?? '—'}</td>
                  <td className="px-4 py-3">{amount(item)}</td>
                  <td className="px-4 py-3 text-content-secondary">{item.by ?? '—'}</td>
                  <td className="px-4 py-2">{receipts(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-border-subtle lg:hidden">
            {data.items.map((item) => (
              <li key={`${item.kind}:${item.id}`} className="space-y-1.5 p-3">
                <div className="flex items-start justify-between gap-3">
                  <Marked text={item.name ?? '—'} query={marks.words} className="min-w-0 break-words text-sm font-semibold text-content" />
                  <span className="shrink-0 text-end text-sm">{amount(item)}</span>
                </div>
                <p className="text-xs text-content-secondary">
                  <Marked
                      text={item.account ?? '—'}
                      query={isSum(marks.numbers, BigInt(item.amount)) ? '' : marks.numbers}
                      className="ltr-content inline-block break-all tabular-nums"
                    />
                  {item.bank && ` · ${item.bank}`}
                </p>
                <p className="text-xs text-content-tertiary">
                  <span className="tabular-nums">{formatDateTime(item.at, locale)}</span>
                  {item.by && ` · ${item.by}`}
                </p>
                {receipts(item)}
              </li>
            ))}
          </ul>
        </>
      )}
      <Lightbox src={photo} onClose={() => setPhoto(null)} label={t('inquiryBank.receipt')} />
    </Card>
  );
}
