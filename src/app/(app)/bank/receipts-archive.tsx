'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  CalendarDays,
  CheckCircle2,
  Clock,
  Copy,
  FileImage,
  Forward,
  Images,
  Inbox,
  LayoutGrid,
  Layers,
  List,
  Megaphone,
  Monitor,
  Search,
  ShieldAlert,
  UserPen,
  Users,
  X,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { formatDateTime } from '@/i18n/format';
import { api } from '@/lib/api-client';
import { EmptyState, Skeleton } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import { Lightbox } from '../manage/inbox/chat-ui';
import { SearchTypeahead } from '@/ui/search-typeahead';
import { Marked } from '@/ui/marked';
import { RecoverReceipts } from './recover-receipts';
import { typedDigits, wordsMatch } from '@/lib/arabic-search';

/** A receipt on the screen answering what was typed: any name or number on it, however it is spelt. */
function receiptMatches(item: Item, term: string): boolean {
  const digits = typedDigits(term);
  if (digits) {
    const sums = [item.transfer.amount, item.read.amount].filter(Boolean).map((value) => String(Number(value)));
    if (sums.includes(String(Number(term.replace(/[^\d.]/g, ''))))) return true;
    return [item.transfer.account, item.read.account, item.transfer.reference, item.read.reference].some((value) =>
      (value ?? '').replace(/\D/g, '').includes(digits),
    );
  }
  return wordsMatch(
    [item.transfer.name, item.origin.by, item.origin.group, item.transfer.bank, item.transfer.reference, item.read.reference].filter(Boolean).join(' '),
    term,
  );
}
import { DateRangePicker, keyOf, type DayRange } from '@/ui/date-range-picker';

type Kind = 'deal' | 'request' | 'tiktok';

interface Item {
  id: string;
  kind: Kind;
  category: Category;
  refId: string;
  at: string;
  url: string;
  thumb: string;
  fromGroup: boolean;
  transfer: { reference: string | null; name: string | null; account: string | null; amount: string; currency: string; bank: string | null };
  sent: boolean;
  origin: { type: string | null; by: string | null; group: string | null };
  read: { amount: string | null; account: string | null; reference: string | null };
}

interface Result {
  total: number;
  sums: { currency: string; amount: number }[];
  items: Item[];
}

interface Step {
  step: string;
  at: string | null;
  who?: string | null;
  group?: string | null;
  how?: string | null;
  count?: number;
  text?: string | null;
}

interface Trail {
  summary: { reference: string | null; name: string | null; account: string | null; amount: string; currency: string; bank: string | null; type: string | null };
  steps: Step[];
}

const UNIT: Record<string, string> = { ILS: '₪', USD: '$', JOD: 'JD', EUR: '€' };
type Category = 'machine' | 'remittance' | 'request' | 'tiktok';
const CATEGORIES: (Category | null)[] = [null, 'machine', 'remittance', 'request', 'tiktok'];
const SOURCES: ('group' | 'desk' | null)[] = [null, 'group', 'desk'];


/** A day as Palestine counts it, YYYY-MM-DD, this many days from today: «all days» reaches back a year. */
const hebronDay = (offset = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' }).format(new Date(Date.now() + offset * 86_400_000));
const lastWeek = (): DayRange => {
  const start = new Date();
  start.setDate(start.getDate() - 6);
  return { from: keyOf(start), to: keyOf(new Date()) };
};

/** Each kind in its own colour, the same on every row, card and chip. */
const CATEGORY_STYLE: Record<Category, string> = {
  machine: 'bg-sky-100 text-sky-800 ring-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/30',
  remittance: 'bg-violet-100 text-violet-800 ring-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:ring-violet-400/30',
  request: 'bg-amber-100 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/30',
  tiktok: 'bg-pink-100 text-pink-800 ring-pink-200 dark:bg-pink-500/15 dark:text-pink-300 dark:ring-pink-400/30',
};

/** The day a moment falls on, as Palestine counts it. */
const dayOfMoment = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' }).format(new Date(iso));

const VIEW_KEY = 'ifms.bankArchive.view';

/** The hour and minute, as Palestine's clock read then. */
const clock = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Hebron' }).format(new Date(iso));

const money = (amount: string | number, currency: string) =>
  `${Number(amount).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${UNIT[currency] ?? currency}`;

/**
 * إشعارات بنك — the receipts every transfer carries, together, newest first:
 * found by any name, an account, a sum, a number or the days, and each one
 * followed back along its way. Only for looking: nothing here changes a
 * transfer or what the bot does.
 */
export function ReceiptsArchive() {
  const { t, locale } = useLocale();
  const toast = useToast();
  const [days, setDays] = useState<DayRange>(lastWeek);
  const from = days.from ?? hebronDay(-364);
  const to = days.to ?? hebronDay(0);
  const [category, setCategory] = useState<Category | null>(null);
  const [source, setSource] = useState<'group' | 'desk' | null>(null);
  const [asked, setAsked] = useState('');
  const [limit, setLimit] = useState(60);
  const [data, setData] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<Item | null>(null);
  /** Shown beside the list on a wide screen. */
  const [selected, setSelected] = useState<Item | null>(null);
  const [view, setView] = useState<'list' | 'photos'>(() => {
    try {
      return window.localStorage.getItem(VIEW_KEY) === 'photos' ? 'photos' : 'list';
    } catch {
      return 'list';
    }
  });
  const chooseView = (next: 'list' | 'photos') => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Not kept: this visit still shows it.
    }
  };
  const [viewing, setViewing] = useState<string | null>(null);
  /** Answers already had, by what was asked: going back to one is instant. */
  const cache = useRef(new Map<string, Result>());
  /** The list filtered by a search, when the box is asked to show everything found. */
  const applySearch = useCallback((term: string) => {
    setAsked(term.trim());
    setLimit(60);
  }, []);
  /** Every receipt of the last three months, by what was typed: the first few, for the box's results. */
  const findRemote = useCallback(
    (term: string) =>
      api
        .get<Result>(`/api/bank/receipts/archive?${new URLSearchParams({ from: hebronDay(-89), to: hebronDay(0), q: term, limit: '8' }).toString()}`)
        .then((found) => found.items),
    [],
  );

  const key = useMemo(() => {
    const params = new URLSearchParams({ from, to, limit: String(limit) });
    if (asked) params.set('q', asked);
    if (category) params.set('category', category);
    if (source) params.set('source', source);
    return params.toString();
  }, [from, to, asked, category, source, limit]);

  /** Read again after receipts were found: the same days, the list as it now is. */
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    const had = cache.current.get(key);
    if (had) setData(had);
    setLoading(true);
    api
      .get<Result>(`/api/bank/receipts/archive?${key}`)
      .then((found) => {
        cache.current.set(key, found);
        if (live) setData(found);
      })
      .catch(() => live && !had && setData({ total: 0, sums: [], items: [] }))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [key, version]);

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => toast.success(t('bankArchive.copied')),
      () => undefined,
    );
  };

  // The receipts by day, newest first, each day with its count and what it came to.
  const byDay = useMemo(() => {
    const out: DayGroup[] = [];
    for (const item of data?.items ?? []) {
      const day = dayOfMoment(item.at);
      let group = out[out.length - 1];
      if (!group || group.day !== day) out.push((group = { day, items: [], sums: {} }));
      group.items.push(item);
      group.sums[item.transfer.currency] = (group.sums[item.transfer.currency] ?? 0) + Number(item.transfer.amount || 0);
    }
    return out;
  }, [data]);
  // On a wide screen the first is open beside the list until another is chosen.
  const current =
    selected && data?.items.some((item) => item.id === selected.id && item.kind === selected.kind) ? selected : (data?.items[0] ?? null);
  const openItem = (item: Item) => {
    if (window.matchMedia('(min-width: 1024px)').matches) setSelected(item);
    else setOpen(item);
  };

  const originLine = (item: Item) =>
    item.kind === 'deal'
      ? t('bankArchive.originDeal', { type: item.origin.type ? t(`transactions.type.${item.origin.type}` as never) : '', who: item.origin.by ?? '—' })
      : item.kind === 'request'
        ? t('bankArchive.originRequest', { who: item.origin.by ?? '—', group: item.origin.group ?? t('bankArchive.aGroup') })
        : t('bankArchive.originTiktok', { who: item.origin.by ?? '—' });

  return (
    <div className="space-y-4">
      {/* --- Search, days, filters --- */}
      <section className="perf-rise relative z-20 space-y-3 rounded-2xl bg-gradient-to-l from-[#1d4ed8] via-[#2563eb] to-[#3b82f6] p-4 text-white shadow-[var(--shadow-md)]">
        <div className="pointer-events-none absolute -top-20 end-10 size-56 rounded-full bg-white/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/15 ring-1 ring-white/25">
            <Images className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-black">{t('bankArchive.title')}</h2>
            <p className="text-xs text-white/80">{t('bankArchive.subtitle')}</p>
          </div>
          <RecoverReceipts
            onDone={() => {
              cache.current.clear();
              setVersion((current) => current + 1);
            }}
          />
          {data && (
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <span className="rounded-xl bg-white/15 px-3 py-1.5 text-center ring-1 ring-white/20">
                <span className="block text-lg font-black leading-none tabular-nums">{data.total}</span>
                <span className="text-[10px] text-white/80">{t('bankArchive.receipts')}</span>
              </span>
              {data.sums.slice(0, 2).map((sum) => (
                <span key={sum.currency} className="rounded-xl bg-white/15 px-3 py-1.5 text-center ring-1 ring-white/20">
                  <span className="block text-lg font-black leading-none tabular-nums" dir="ltr">
                    {money(sum.amount, sum.currency)}
                  </span>
                  <span className="text-[10px] text-white/80">{t('bankArchive.total')}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="relative flex flex-col gap-2 sm:flex-row">
          <SearchTypeahead<Item>
            applied={asked}
            onApply={applySearch}
            onOpen={openItem}
            placeholder={t('bankArchive.search')}
            recentKey="ifms.bankArchive.recentSearches"
            keyOf={(item) => `${item.kind}:${item.id}`}
            local={{ items: data?.items ?? [], match: receiptMatches, label: t('typeahead.onScreen') }}
            remote={{ fetch: findRemote, label: t('bankArchive.last90') }}
            className="flex-1 text-content"
            boxClassName="bg-white text-gray-900 shadow-sm ring-white/60"
            render={(item, term) => (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={item.thumb} alt="" loading="lazy" className="size-11 shrink-0 rounded-lg object-cover ring-1 ring-border-subtle" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <Marked text={item.transfer.name ?? '—'} query={term} className="truncate text-sm font-bold" />
                    <KindChip category={item.category} />
                  </span>
                  <span className="block truncate text-xs text-content-secondary">
                    {item.transfer.account && <Marked text={item.transfer.account} query={term} className="font-mono" />}
                    {item.transfer.bank && <span className="text-content-tertiary"> · {item.transfer.bank}</span>}
                  </span>
                </span>
                <span className="shrink-0 space-y-0.5 text-end">
                  <span className="block text-sm font-black tabular-nums" dir="ltr">
                    {money(item.transfer.amount, item.transfer.currency)}
                  </span>
                  <StatusMark sent={item.sent} />
                </span>
              </>
            )}
          />
          <div className="rounded-xl bg-white text-gray-900 shadow-sm">
            <DateRangePicker
              value={days}
              onChange={(range) => {
                setDays(range);
                setLimit(60);
              }}
              className="h-10"
            />
          </div>
        </div>

        <div className="relative flex flex-wrap items-center gap-2">
          <Segmented
            options={CATEGORIES.map((entry) => ({ key: entry ?? 'all', label: t(`bankArchive.kind.${entry ?? 'all'}` as never) }))}
            value={category ?? 'all'}
            onChange={(key) => {
              setCategory(key === 'all' ? null : (key as Category));
              setLimit(60);
            }}
          />
          <Segmented
            options={SOURCES.map((entry) => ({ key: entry ?? 'any', label: t(`bankArchive.source.${entry ?? 'any'}` as never) }))}
            value={source ?? 'any'}
            onChange={(key) => {
              setSource(key === 'any' ? null : (key as 'group' | 'desk'));
              setLimit(60);
            }}
          />
        </div>
      </section>

      {/* --- The receipts --- */}
      {!data ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_420px]">
          <div className="space-y-2">
            {Array.from({ length: 7 }, (_, index) => (
              <Skeleton key={index} className="h-[76px] rounded-xl" />
            ))}
          </div>
          <Skeleton className="hidden h-[520px] rounded-2xl lg:block" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState title={asked ? t('bankArchive.noMatch') : t('bankArchive.empty')} />
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-content-tertiary">
              {t('bankArchive.showing', { shown: data.items.length, total: data.total })}
            </span>
            <div className="inline-flex rounded-xl bg-surface-sunken p-1" role="tablist">
              {(['list', 'photos'] as const).map((option) => {
                const Icon = option === 'list' ? List : LayoutGrid;
                return (
                  <button
                    key={option}
                    type="button"
                    role="tab"
                    aria-selected={view === option}
                    onClick={() => chooseView(option)}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition',
                      view === option ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
                    )}
                  >
                    <Icon className="size-4" />
                    {t(`bankArchive.view.${option}` as never)}
                  </button>
                );
              })}
            </div>
          </div>

          {view === 'list' ? (
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_420px]">
              <div className={cn('space-y-4 transition-opacity', loading && 'opacity-70')}>
                {byDay.map((day) => (
                  <section key={day.day} className="overflow-hidden rounded-2xl bg-surface ring-1 ring-border-subtle">
                    <DayHeader day={day} />
                    <ul className="divide-y divide-border-subtle">
                      {day.items.map((item) => (
                        <li key={`${item.kind}:${item.id}`}>
                          <Row item={item} active={current?.id === item.id && current.kind === item.kind} onOpen={() => openItem(item)} origin={originLine(item)} />
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
              <aside className="sticky top-4 hidden max-h-[calc(100vh-2rem)] overflow-hidden rounded-2xl bg-surface ring-1 ring-border-subtle lg:flex lg:flex-col">
                {current ? (
                  <>
                    <header className="flex items-center gap-2 border-b border-border-subtle px-4 py-3">
                      <ArrowLeftRight className="size-5 text-primary-text" />
                      <h3 className="flex-1 font-black">{t('bankArchive.trailTitle')}</h3>
                    </header>
                    <div className="flex-1 overflow-y-auto p-4">
                      <TrailBody item={current} onView={setViewing} onCopy={copy} />
                    </div>
                  </>
                ) : (
                  <p className="p-6 text-center text-sm text-content-tertiary">{t('bankArchive.pickOne')}</p>
                )}
              </aside>
            </div>
          ) : (
            <div className={cn('space-y-5 transition-opacity', loading && 'opacity-70')}>
              {byDay.map((day) => (
                <section key={day.day} className="space-y-2">
                  <DayHeader day={day} bare />
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                    {day.items.map((item, index) => (
                      <Card key={`${item.kind}:${item.id}`} item={item} index={index} onOpen={() => setOpen(item)} origin={originLine(item)} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {data.total > data.items.length && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setLimit((value) => Math.min(value + 60, 300))}
                disabled={limit >= 300}
                className="h-10 rounded-xl px-5 text-sm font-semibold ring-1 ring-border-subtle hover:bg-surface-sunken disabled:opacity-50"
              >
                {limit >= 300 ? t('bankArchive.narrow') : t('bankArchive.more', { count: data.total - data.items.length })}
              </button>
            </div>
          )}
        </>
      )}

      {open && <TrailPanel item={open} onClose={() => setOpen(null)} onView={setViewing} onCopy={copy} />}
      <Lightbox src={viewing} onClose={() => setViewing(null)} label={t('bankArchive.title')} />
    </div>
  );
}

interface DayGroup {
  day: string;
  items: Item[];
  sums: Record<string, number>;
}

/** A day's heading: its name, how many receipts, and what they came to. */
function DayHeader({ day, bare = false }: { day: DayGroup; bare?: boolean }) {
  const { t, locale } = useLocale();
  const tag = locale === 'ar' ? 'ar-u-nu-latn' : 'en-GB';
  const name =
    day.day === hebronDay(0)
      ? t('bankArchive.today')
      : day.day === hebronDay(-1)
        ? t('bankArchive.yesterday')
        : new Intl.DateTimeFormat(tag, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day.day}T12:00:00Z`));
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5',
        bare ? 'px-1' : 'border-b border-border-subtle bg-surface-sunken/60',
      )}
    >
      <CalendarDays className="size-4 text-primary-text" />
      <span className="font-black">{name}</span>
      <span className="rounded-full bg-primary-subtle px-2 py-0.5 text-[11px] font-bold text-primary-text">
        {t('bankArchive.count', { count: day.items.length })}
      </span>
      <span className="ms-auto flex flex-wrap gap-x-3 text-sm font-bold tabular-nums text-content-secondary">
        {Object.entries(day.sums).map(([currency, amount]) => (
          <span key={currency} dir="ltr">
            {money(amount, currency)}
          </span>
        ))}
      </span>
    </div>
  );
}

function KindChip({ category }: { category: Category }) {
  const { t } = useLocale();
  return (
    <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold ring-1', CATEGORY_STYLE[category])}>
      {t(`bankArchive.kind.${category}` as never)}
    </span>
  );
}

function StatusMark({ sent }: { sent: boolean }) {
  const { t } = useLocale();
  return (
    <span className={cn('inline-flex items-center gap-1 text-[11px] font-semibold', sent ? 'text-success-text' : 'text-warning-text')}>
      {sent ? <CheckCircle2 className="size-3.5" /> : <Clock className="size-3.5" />}
      {sent ? t('bankArchive.sent') : t('bankArchive.waiting')}
    </span>
  );
}

/** One receipt as a line of the list: its picture, who and where, the sum, the time and whether it went. */
function Row({ item, active, onOpen, origin }: { item: Item; active: boolean; onOpen: () => void; origin: string }) {
  const { locale } = useLocale();
  const differs = item.read.amount !== null && Math.abs(Number(item.read.amount) - Number(item.transfer.amount)) >= 1;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={active}
      className={cn(
        'relative flex w-full items-center gap-3 px-3 py-2.5 text-start transition sm:px-4',
        active ? 'hover:bg-surface-sunken/70 lg:bg-primary-subtle/70' : 'hover:bg-surface-sunken/70',
      )}
    >
      {active && <span className="absolute inset-y-2 start-0 hidden w-1 rounded-e-full bg-primary lg:block" aria-hidden />}
      <span className="relative shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.thumb} alt="" loading="lazy" decoding="async" className="size-14 rounded-xl object-cover ring-1 ring-border-subtle" />
        {item.fromGroup && (
          <span className="absolute -bottom-1 -end-1 grid size-5 place-items-center rounded-full bg-surface text-content-secondary ring-1 ring-border-subtle">
            <Users className="size-3" />
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex items-center gap-2">
          <span className="truncate font-bold">{item.transfer.name ?? '—'}</span>
          <KindChip category={item.category} />
        </span>
        <span className="flex items-center gap-2 text-xs text-content-secondary">
          {item.transfer.account && (
            <span className="truncate font-mono" dir="ltr">
              {item.transfer.account}
            </span>
          )}
          {item.transfer.bank && <span className="shrink-0 text-content-tertiary">· {item.transfer.bank}</span>}
        </span>
        <span className="block truncate text-[11px] text-content-tertiary">{origin}</span>
      </span>
      <span className="shrink-0 space-y-0.5 text-end">
        <span className="block text-base font-black tabular-nums" dir="ltr">
          {money(item.transfer.amount, item.transfer.currency)}
        </span>
        {differs && <span className="block text-[10.5px] font-bold text-warning-text" dir="ltr">≠ {Number(item.read.amount).toLocaleString('en-US')}</span>}
        <span className="block text-[11px] tabular-nums text-content-tertiary">{clock(item.at, locale)}</span>
        <StatusMark sent={item.sent} />
      </span>
    </button>
  );
}

/** One receipt as a card, for looking over the pictures. */
function Card({ item, index, onOpen, origin }: { item: Item; index: number; onOpen: () => void; origin: string }) {
  const { t, locale } = useLocale();
  const differs = item.read.amount !== null && Math.abs(Number(item.read.amount) - Number(item.transfer.amount)) >= 1;
  return (
    <button
      type="button"
      onClick={onOpen}
      style={{ animationDelay: `${Math.min(index, 15) * 25}ms` }}
      className="perf-rise group overflow-hidden rounded-2xl bg-surface text-start ring-1 ring-border-subtle transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-md)]"
    >
      <span className="relative block aspect-square w-full bg-surface-sunken">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.thumb} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
        <span className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/60 to-transparent" />
        <span className="absolute top-2 start-2">
          <KindChip category={item.category} />
        </span>
        <span className="absolute bottom-2 start-2 text-lg font-black text-white drop-shadow" dir="ltr">
          {money(item.transfer.amount, item.transfer.currency)}
        </span>
        <span className="absolute inset-0 grid place-items-center text-sm font-bold text-white opacity-0 transition group-hover:bg-black/25 group-hover:opacity-100">
          {t('bankArchive.follow')}
        </span>
      </span>
      <span className="block space-y-1 p-2.5">
        <span className="block truncate font-bold">{item.transfer.name ?? '—'}</span>
        {differs && (
          <span className="block text-[11px] font-semibold text-warning-text">
            {t('bankArchive.readAs', { amount: Number(item.read.amount).toLocaleString('en-US') })}
          </span>
        )}
        <span className="block truncate font-mono text-xs text-content-secondary" dir="ltr">
          {item.transfer.account}
        </span>
        <span className="block truncate text-[11px] text-content-tertiary">{origin}</span>
        <span className="flex items-center justify-between gap-2">
          <span className="text-[11px] tabular-nums text-content-tertiary">{clock(item.at, locale)}</span>
          <StatusMark sent={item.sent} />
        </span>
      </span>
    </button>
  );
}

/** A row of choices, one of them on: the period's kind, or where the receipt came from. */
function Segmented({ options, value, onChange }: { options: { key: string; label: string }[]; value: string; onChange: (key: string) => void }) {
  return (
    <div className="flex max-w-full gap-0.5 overflow-x-auto rounded-xl bg-white/15 p-1 ring-1 ring-white/20 [scrollbar-width:none]" role="tablist">
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          role="tab"
          aria-selected={value === option.key}
          onClick={() => onChange(option.key)}
          className={cn(
            'h-8 shrink-0 whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition sm:text-sm',
            value === option.key ? 'bg-white text-[#1d4ed8] shadow' : 'text-white/85 hover:bg-white/10 hover:text-white',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const STEP_ICON: Record<string, typeof Inbox> = {
  RECORDED: UserPen,
  ASKED: Inbox,
  ANNOUNCED: Megaphone,
  FORWARDED: Forward,
  RECEIPT: FileImage,
  OTHER_RECEIPTS: Layers,
  REFUSED: ShieldAlert,
  SENT: CheckCircle2,
  WAITING: Clock,
};

/** A transfer followed along its way: its receipt above and each step below. */
function TrailBody({ item, onView, onCopy }: { item: Item; onView: (url: string) => void; onCopy: (text: string) => void }) {
  const { t, locale } = useLocale();
  const [trail, setTrail] = useState<Trail | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setTrail(null);
    setFailed(false);
    api
      .get<Trail>(`/api/bank/receipts/trail?kind=${item.kind}&refId=${encodeURIComponent(item.refId)}&receiptId=${encodeURIComponent(item.id)}`)
      .then((found) => live && setTrail(found))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [item]);

  const sentence = (step: Step) => {
    const how = step.how ?? '';
    const params = {
      who: step.who ?? '—',
      group: step.group ?? t('bankArchive.aGroup'),
      type: step.step === 'RECORDED' && item.kind === 'deal' && how ? t(`transactions.type.${how}` as never) : '',
      count: String(step.count ?? 0),
    };
    const key =
      step.step === 'RECORDED'
        ? item.kind === 'deal'
          ? 'recordedDeal'
          : item.kind === 'tiktok'
            ? 'recordedTiktok'
            : 'recordedByHand'
        : step.step === 'ASKED'
          ? how === 'AUTO'
            ? 'askedAuto'
            : 'asked'
          : step.step === 'FORWARDED'
            ? how === 'AUTO'
              ? 'forwardedAuto'
              : 'forwarded'
            : step.step === 'RECEIPT'
              ? how === 'GROUP'
                ? 'receiptGroup'
                : 'receiptDesk'
              : step.step.toLowerCase().replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());
    return t(`bankArchive.step.${key}` as never, params);
  };

  return (
    <div className="space-y-4">
      <button type="button" onClick={() => onView(item.url)} className="block w-full overflow-hidden rounded-xl bg-surface-sunken ring-1 ring-border-subtle">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.url} alt="" className="max-h-80 w-full object-contain" />
      </button>

      <div className="space-y-1.5 rounded-xl bg-surface-sunken p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-2xl font-black tabular-nums" dir="ltr">
            {money(item.transfer.amount, item.transfer.currency)}
          </span>
          <KindChip category={item.category} />
        </div>
        {item.transfer.name && <div className="text-base font-bold">{item.transfer.name}</div>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-content-secondary">
          {item.transfer.account && (
            <button type="button" onClick={() => onCopy(item.transfer.account!)} className="inline-flex items-center gap-1 font-mono hover:text-content" dir="ltr">
              <Copy className="size-3.5" />
              {item.transfer.account}
            </button>
          )}
          {item.transfer.bank && <span>{item.transfer.bank}</span>}
          <StatusMark sent={item.sent} />
        </div>
        <div className="flex flex-wrap gap-x-3 text-xs text-content-tertiary">
          {item.transfer.reference && <span className="font-mono" dir="ltr">{item.transfer.reference}</span>}
          {item.read.reference && (
            <span className="font-mono" dir="ltr">
              {t('bankArchive.receiptNumber')}: {item.read.reference}
            </span>
          )}
          {item.read.amount && <span>{t('bankArchive.readAs', { amount: Number(item.read.amount).toLocaleString('en-US') })}</span>}
        </div>
      </div>

      {failed ? (
        <p className="text-sm text-content-secondary">{t('errors.generic')}</p>
      ) : !trail ? (
        <div className="space-y-3">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-12 rounded-xl" />
          ))}
        </div>
      ) : (
        <ol className="relative space-y-3 ps-1">
          <span className="absolute inset-y-2 start-[19px] w-px bg-border-subtle" aria-hidden />
          {trail.steps.map((step, index) => {
            const Icon = STEP_ICON[step.step] ?? Monitor;
            const done = step.step === 'SENT';
            const warn = step.step === 'REFUSED' || step.step === 'WAITING';
            return (
              <li key={`${step.step}:${index}`} className="perf-rise relative flex gap-3" style={{ animationDelay: `${index * 50}ms` }}>
                <span
                  className={cn(
                    'relative z-10 grid size-10 shrink-0 place-items-center rounded-xl ring-4 ring-surface',
                    done ? 'bg-success-subtle text-success-text' : warn ? 'bg-warning-subtle text-warning-text' : 'bg-primary-subtle text-primary-text',
                  )}
                >
                  <Icon className="size-5" />
                </span>
                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="text-sm font-semibold leading-snug">{sentence(step)}</div>
                  {step.at && <div className="text-[11px] text-content-tertiary">{formatDateTime(step.at, locale)}</div>}
                  {step.text && (
                    <p className="mt-1 whitespace-pre-line rounded-lg bg-surface-sunken px-2.5 py-1.5 text-xs text-content-secondary">{step.text}</p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** On a narrow screen: the same, in a panel over the page. */
function TrailPanel({
  item,
  onClose,
  onView,
  onCopy,
}: {
  item: Item;
  onClose: () => void;
  onView: (url: string) => void;
  onCopy: (text: string) => void;
}) {
  const { t } = useLocale();
  useEffect(() => {
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside className="flex h-full w-full max-w-md flex-col bg-surface shadow-2xl animate-in" role="dialog" aria-modal="true">
        <header className="flex items-center gap-2 border-b border-border-subtle px-4 py-3">
          <ArrowLeftRight className="size-5 text-primary-text" />
          <h3 className="flex-1 font-black">{t('bankArchive.trailTitle')}</h3>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="grid size-8 place-items-center rounded-lg hover:bg-surface-sunken">
            <X className="size-4" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-4">
          <TrailBody item={item} onView={onView} onCopy={onCopy} />
        </div>
      </aside>
    </div>
  );
}
