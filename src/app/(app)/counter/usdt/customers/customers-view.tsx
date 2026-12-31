'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDownToLine, ArrowUpFromLine, ChevronLeft, Clock, Search, Users, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, queryString } from '@/lib/api-client';
import { typedDigits, wordsMatch } from '@/lib/arabic-search';
import { Badge, Card, EmptyState } from '@/ui/primitives';
import { DateText, Money } from '@/ui/display';
import { Marked } from '@/ui/marked';
import { cn } from '@/ui/utils';

export interface DirectoryRow {
  id: string;
  code: string;
  fullNameAr: string;
  fullNameEn: string;
  phone: string | null;
  isBlocked: boolean;
  inDeals: number;
  inCoins: string;
  outDeals: number;
  outCoins: string;
  lastAt: string | null;
  groups: number;
}

interface OtherHit {
  id: string;
  code: string;
  fullNameAr: string;
  fullNameEn: string;
  phone: string | null;
}

interface Recent {
  id: string;
  name: string;
  code: string;
}

const RECENT_KEY = 'usdt-customers-recent';
const PAGE = 50;
const SORTS = ['latest', 'brought', 'bought', 'deals', 'name'] as const;
type Sort = (typeof SORTS)[number];
const FILTERS = ['all', 'active', 'groups', 'buyers', 'blocked'] as const;
type Filter = (typeof FILTERS)[number];

const nameOf = (row: { fullNameAr: string; fullNameEn: string }) => row.fullNameAr || row.fullNameEn;

/** Two letters for the circle: the first of the first two words. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words[0]?.[0] ?? '?') + (words[1]?.[0] ?? '');
}

const TINTS = [
  'bg-sky-100 text-sky-800',
  'bg-emerald-100 text-emerald-800',
  'bg-amber-100 text-amber-800',
  'bg-violet-100 text-violet-800',
  'bg-rose-100 text-rose-800',
  'bg-teal-100 text-teal-800',
  'bg-indigo-100 text-indigo-800',
];

/** The same customer, the same colour, every time. */
function tintOf(id: string): string {
  let hash = 0;
  for (const letter of id) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return TINTS[hash % TINTS.length]!;
}

function Avatar({ id, name, size = 'md' }: { id: string; name: string; size?: 'sm' | 'md' }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full font-bold',
        size === 'sm' ? 'size-9 text-xs' : 'size-11 text-sm',
        tintOf(id),
      )}
    >
      {initials(name)}
    </span>
  );
}

/** Found by every word typed, in any order and however spelt, or by the digits of a code or a phone. */
function matches(row: { code: string; fullNameAr: string; fullNameEn: string; phone: string | null }, query: string): boolean {
  const digits = typedDigits(query);
  if (digits.length >= 3) {
    // A phone however it was written: 0599…, 970599…, +970 599…; a code by its own digits.
    const local = digits.replace(/^0+/, '');
    const phone = (row.phone ?? '').replace(/\D/g, '');
    return (local.length >= 3 && phone.includes(local)) || row.code.replace(/\D/g, '').includes(digits);
  }
  return wordsMatch(`${row.fullNameAr} ${row.fullNameEn} ${row.code}`, query);
}

/** How well a row answers what was typed: a name that starts with it first. */
function rank(row: DirectoryRow, query: string): number {
  const name = nameOf(row);
  const first = query.trim().split(/\s+/)[0] ?? '';
  return wordsMatch(name.split(/\s+/)[0] ?? '', first) ? 0 : 1;
}

function readRecent(): Recent[] {
  try {
    const kept = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as Recent[];
    return Array.isArray(kept) ? kept.slice(0, 8) : [];
  } catch {
    return [];
  }
}

/**
 * The USDT customers' directory: searched as the teller types, as a social
 * site searches its people — the best matches under the box at once, by any
 * spelling of the name or any part of the number, the customers last opened
 * waiting there before a letter is typed, and the keyboard alone enough to
 * reach one. Below it the whole list, sorted and narrowed as the teller asks.
 */
export function CustomersView({ rows }: { rows: DirectoryRow[] }) {
  const { t } = useLocale();
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [others, setOthers] = useState<OtherHit[]>([]);
  const [sort, setSort] = useState<Sort>('latest');
  const [filter, setFilter] = useState<Filter>('all');
  const [shown, setShown] = useState(PAGE);
  // What narrows the list: set by "show all results", not by every key.
  const [listQuery, setListQuery] = useState('');

  useEffect(() => setRecent(readRecent()), []);

  // Closed by a click anywhere else.
  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, []);

  const monthStart = useMemo(() => {
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    return start.getTime();
  }, []);

  const term = query.trim();
  const hits = useMemo(
    () =>
      term
        ? rows
            .filter((row) => matches(row, term))
            .sort((a, b) => rank(a, term) - rank(b, term))
            .slice(0, 7)
        : [],
    [rows, term],
  );
  const totalHits = useMemo(() => (term ? rows.filter((row) => matches(row, term)).length : 0), [rows, term]);

  // Every customer, not only those with USDT deals yet: asked of the server, a moment after the typing stops.
  useEffect(() => {
    setOthers([]);
    if (term.length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      api
        .get<OtherHit[]>(`/api/customers${queryString({ quick: true, search: term })}`)
        .then((found) => {
          if (!live) return;
          const known = new Set(rows.map((row) => row.id));
          setOthers(found.filter((hit) => !known.has(hit.id)).slice(0, 4));
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [term, rows]);

  const remember = useCallback((entry: Recent) => {
    const next = [entry, ...readRecent().filter((item) => item.id !== entry.id)].slice(0, 8);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* a full or blocked storage only costs the list of recent ones */
    }
    setRecent(next);
  }, []);

  const forget = (id: string | null) => {
    const next = id ? readRecent().filter((item) => item.id !== id) : [];
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* nothing to do */
    }
    setRecent(next);
  };

  const go = (entry: Recent) => {
    remember(entry);
    setOpen(false);
    router.push(`/counter/usdt/customers/${entry.id}`);
  };

  // What the keyboard moves through, in the order it is shown.
  const options: ({ kind: 'go'; entry: Recent } | { kind: 'all' })[] = term
    ? [
        ...hits.map((row) => ({ kind: 'go' as const, entry: { id: row.id, name: nameOf(row), code: row.code } })),
        ...others.map((hit) => ({ kind: 'go' as const, entry: { id: hit.id, name: nameOf(hit), code: hit.code } })),
        ...(totalHits > 0 ? [{ kind: 'all' as const }] : []),
      ]
    : recent.map((entry) => ({ kind: 'go' as const, entry }));

  useEffect(() => setActive(0), [term]);

  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    if (option.kind === 'go') go(option.entry);
    else {
      setListQuery(term);
      setShown(PAGE);
      setOpen(false);
      input.current?.blur();
    }
  };

  const onKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(index + 1, Math.max(options.length - 1, 0)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (open && options.length > 0) choose(active);
      else {
        setListQuery(term);
        setShown(PAGE);
      }
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  const clear = () => {
    setQuery('');
    setListQuery('');
    setShown(PAGE);
    input.current?.focus();
  };

  // --- The list below ---------------------------------------------------
  const listed = useMemo(() => {
    const narrowed = rows.filter((row) => {
      if (listQuery && !matches(row, listQuery)) return false;
      if (filter === 'active') return row.lastAt !== null && new Date(row.lastAt).getTime() >= monthStart;
      if (filter === 'groups') return row.groups > 0;
      if (filter === 'buyers') return row.outDeals > 0;
      if (filter === 'blocked') return row.isBlocked;
      return true;
    });
    const coins = (value: string) => BigInt(value || '0');
    const by: Record<Sort, (a: DirectoryRow, b: DirectoryRow) => number> = {
      latest: (a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? ''),
      brought: (a, b) => (coins(b.inCoins) > coins(a.inCoins) ? 1 : coins(b.inCoins) < coins(a.inCoins) ? -1 : 0),
      bought: (a, b) => (coins(b.outCoins) > coins(a.outCoins) ? 1 : coins(b.outCoins) < coins(a.outCoins) ? -1 : 0),
      deals: (a, b) => b.inDeals + b.outDeals - (a.inDeals + a.outDeals),
      name: (a, b) => nameOf(a).localeCompare(nameOf(b), 'ar'),
    };
    return narrowed.sort(by[sort]);
  }, [rows, listQuery, filter, sort, monthStart]);

  const summary = useMemo(() => {
    let brought = 0n;
    let bought = 0n;
    let active = 0;
    for (const row of rows) {
      brought += BigInt(row.inCoins || '0');
      bought += BigInt(row.outCoins || '0');
      if (row.lastAt && new Date(row.lastAt).getTime() >= monthStart) active += 1;
    }
    return { brought, bought, active };
  }, [rows, monthStart]);

  const counts: Record<Filter, number> = useMemo(
    () => ({
      all: rows.length,
      active: rows.filter((row) => row.lastAt && new Date(row.lastAt).getTime() >= monthStart).length,
      groups: rows.filter((row) => row.groups > 0).length,
      buyers: rows.filter((row) => row.outDeals > 0).length,
      blocked: rows.filter((row) => row.isBlocked).length,
    }),
    [rows, monthStart],
  );

  const showDropdown = open && (term ? true : recent.length > 0);

  return (
    <div className="space-y-4">
      {/* The search, and what it finds as the teller types. */}
      <div ref={box} className="relative">
        <div
          className={cn(
            'flex h-12 items-center gap-2 rounded-full border bg-surface px-4 shadow-[var(--shadow-sm)] transition-colors',
            open ? 'border-primary ring-2 ring-primary/15' : 'border-border-base',
          )}
        >
          <Search className="size-5 shrink-0 text-content-tertiary" />
          <input
            ref={input}
            type="search"
            role="combobox"
            aria-expanded={showDropdown}
            aria-controls="usdt-customer-results"
            aria-autocomplete="list"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
              if (!event.target.value.trim()) setListQuery('');
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKey}
            placeholder={t('usdtCustomers.search')}
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-content outline-none placeholder:text-content-tertiary [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={clear}
              aria-label={t('common.clear')}
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-content-secondary hover:text-content"
            >
              <X className="size-4" />
            </button>
          )}
        </div>

        {showDropdown && (
          <div
            id="usdt-customer-results"
            role="listbox"
            className="absolute inset-x-0 top-full z-30 mt-2 max-h-[70vh] overflow-y-auto rounded-2xl border border-border-base bg-surface p-2 shadow-[var(--shadow-lg)]"
          >
            {!term ? (
              <>
                <div className="flex items-center justify-between px-2 pb-1 pt-1">
                  <p className="text-sm font-bold text-content">{t('usdtCustomers.recentTitle')}</p>
                  <button type="button" onClick={() => forget(null)} className="text-xs font-medium text-primary-text hover:underline">
                    {t('usdtCustomers.clearRecent')}
                  </button>
                </div>
                {recent.map((entry, index) => (
                  <div
                    key={entry.id}
                    role="option"
                    aria-selected={active === index}
                    onMouseEnter={() => setActive(index)}
                    className={cn('flex items-center gap-3 rounded-xl px-2 py-2', active === index && 'bg-surface-hover')}
                  >
                    <button type="button" onClick={() => go(entry)} className="flex min-w-0 flex-1 items-center gap-3 text-start">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-content-tertiary">
                        <Clock className="size-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-content">{entry.name}</span>
                        <span className="block font-mono text-xs text-content-tertiary ltr-content">{entry.code}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => forget(entry.id)}
                      aria-label={t('usdtCustomers.removeRecent')}
                      className="flex size-8 shrink-0 items-center justify-center rounded-full text-content-tertiary hover:bg-surface-sunken hover:text-content"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                ))}
              </>
            ) : hits.length === 0 && others.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-content-tertiary">{t('usdtCustomers.noMatchFor', { term })}</p>
            ) : (
              <>
                {hits.map((row, index) => (
                  <button
                    key={row.id}
                    type="button"
                    role="option"
                    aria-selected={active === index}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(index)}
                    className={cn('flex w-full items-center gap-3 rounded-xl px-2 py-2 text-start', active === index && 'bg-surface-hover')}
                  >
                    <Avatar id={row.id} name={nameOf(row)} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <Marked text={nameOf(row)} query={term} className="truncate text-sm font-semibold text-content" />
                        {row.isBlocked && <Badge tone="danger">{t('usdtCustomers.blocked')}</Badge>}
                      </span>
                      <span className="flex flex-wrap items-center gap-x-2 text-xs text-content-tertiary">
                        <Marked text={row.code} query={term} className="font-mono ltr-content" />
                        {row.phone && <Marked text={row.phone} query={term} className="ltr-content" />}
                        <span>· {t('usdtCustomers.dealsShort', { count: row.inDeals + row.outDeals })}</span>
                      </span>
                    </span>
                    {row.lastAt && (
                      <span className="hidden shrink-0 text-xs text-content-tertiary sm:block">
                        <DateText value={row.lastAt} relative />
                      </span>
                    )}
                  </button>
                ))}
                {others.length > 0 && (
                  <>
                    <p className="px-2 pb-1 pt-3 text-xs font-semibold text-content-tertiary">{t('usdtCustomers.othersTitle')}</p>
                    {others.map((hit, offset) => {
                      const index = hits.length + offset;
                      return (
                        <button
                          key={hit.id}
                          type="button"
                          role="option"
                          aria-selected={active === index}
                          onMouseEnter={() => setActive(index)}
                          onClick={() => choose(index)}
                          className={cn('flex w-full items-center gap-3 rounded-xl px-2 py-2 text-start', active === index && 'bg-surface-hover')}
                        >
                          <Avatar id={hit.id} name={nameOf(hit)} size="sm" />
                          <span className="min-w-0 flex-1">
                            <Marked text={nameOf(hit)} query={term} className="block truncate text-sm font-medium text-content" />
                            <span className="flex items-center gap-2 text-xs text-content-tertiary">
                              <span className="font-mono ltr-content">{hit.code}</span>
                              <span>· {t('usdtCustomers.noUsdtYet')}</span>
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </>
                )}
                {totalHits > 0 && (
                  <button
                    type="button"
                    role="option"
                    aria-selected={active === options.length - 1}
                    onMouseEnter={() => setActive(options.length - 1)}
                    onClick={() => choose(options.length - 1)}
                    className={cn(
                      'mt-1 flex w-full items-center gap-3 rounded-xl border-t border-border-subtle px-2 py-2.5 text-start',
                      active === options.length - 1 && 'bg-surface-hover',
                    )}
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary-text">
                      <Search className="size-4" />
                    </span>
                    <span className="text-sm font-medium text-primary-text">{t('usdtCustomers.showAll', { term, count: totalHits })}</span>
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* The figures of the whole directory. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={t('usdtCustomers.count')} value={rows.length.toLocaleString('en-US')} icon={<Users />} />
        <Tile label={t('usdtCustomers.brought')} value={<Money value={summary.brought.toString()} currency="USDT" />} icon={<ArrowDownToLine />} />
        <Tile label={t('usdtCustomers.bought')} value={<Money value={summary.bought.toString()} currency="USDT" />} icon={<ArrowUpFromLine />} />
        <Tile label={t('usdtCustomers.activeMonth')} value={summary.active.toLocaleString('en-US')} icon={<Clock />} />
      </div>

      {/* How the list is narrowed and ordered. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="-mx-1 flex max-w-full gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
          {FILTERS.filter((key) => key !== 'blocked' || counts.blocked > 0).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setFilter(key);
                setShown(PAGE);
              }}
              className={cn(
                'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors',
                filter === key ? 'bg-primary text-white' : 'bg-surface-sunken text-content-secondary hover:text-content',
              )}
            >
              {t(`usdtCustomers.filter.${key}` as never)}
              <span className={cn('text-xs tabular-nums', filter === key ? 'text-white/80' : 'text-content-tertiary')}>{counts[key]}</span>
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-content-secondary">
          {t('usdtCustomers.sortBy')}
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as Sort)}
            className="h-8 rounded-full border border-border-base bg-surface px-3 text-sm text-content"
          >
            {SORTS.map((key) => (
              <option key={key} value={key}>
                {t(`usdtCustomers.sort.${key}` as never)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {listQuery && (
        <div className="flex items-center gap-2 text-sm text-content-secondary">
          <span>{t('usdtCustomers.resultsFor', { term: listQuery, count: listed.length })}</span>
          <button type="button" onClick={clear} className="font-medium text-primary-text hover:underline">
            {t('usdtCustomers.clearSearch')}
          </button>
        </div>
      )}

      {listed.length === 0 ? (
        <Card>
          <EmptyState icon={<Users />} title={rows.length === 0 ? t('usdtCustomers.none') : t('usdtCustomers.noMatch')} />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          {/* Column heads, on a screen wide enough for columns. */}
          <div className="hidden grid-cols-[minmax(0,2.4fr)_1fr_1fr_0.7fr_1fr_24px] gap-4 border-b border-border-subtle bg-surface-sunken/60 px-4 py-2 text-xs font-medium text-content-tertiary md:grid">
            <span>{t('usdtCustomers.colCustomer')}</span>
            <span>{t('usdtCustomers.brought')}</span>
            <span>{t('usdtCustomers.bought')}</span>
            <span>{t('usdtCustomers.colDeals')}</span>
            <span>{t('usdtCustomers.lastDeal')}</span>
            <span />
          </div>
          <ul className="divide-y divide-border-subtle">
            {listed.slice(0, shown).map((row) => {
              const name = nameOf(row);
              const recentNow = row.lastAt !== null && new Date(row.lastAt).getTime() >= monthStart;
              return (
                <li key={row.id}>
                  <Link
                    href={`/counter/usdt/customers/${row.id}`}
                    onClick={() => remember({ id: row.id, name, code: row.code })}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-surface-hover md:grid-cols-[minmax(0,2.4fr)_1fr_1fr_0.7fr_1fr_24px]"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="relative">
                        <Avatar id={row.id} name={name} />
                        {recentNow && <span className="absolute -bottom-0.5 -end-0.5 size-3 rounded-full border-2 border-surface bg-success" aria-hidden />}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5">
                          <Marked text={name} query={listQuery} className="truncate text-sm font-semibold text-content" />
                          {row.isBlocked && <Badge tone="danger">{t('usdtCustomers.blocked')}</Badge>}
                          {row.groups > 0 && <Badge tone="success">{t('usdtCustomers.hasGroup')}</Badge>}
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-content-tertiary">
                          <span className="whitespace-nowrap font-mono ltr-content">{row.code}</span>
                          {row.phone && <span className="whitespace-nowrap ltr-content">{row.phone}</span>}
                        </span>
                      </span>
                    </span>

                    {/* On a phone: the two figures under each other, at the end. */}
                    <span className="text-end text-xs text-content-secondary md:hidden">
                      <span className="block">
                        <ArrowDownToLine className="me-1 inline size-3" />
                        <Money value={row.inCoins} className="font-semibold text-content" />
                      </span>
                      {row.outDeals > 0 && (
                        <span className="block">
                          <ArrowUpFromLine className="me-1 inline size-3" />
                          <Money value={row.outCoins} className="font-semibold text-content" />
                        </span>
                      )}
                      {row.lastAt && (
                        <span className="block text-content-tertiary">
                          <DateText value={row.lastAt} relative />
                        </span>
                      )}
                    </span>

                    <span className="hidden text-sm md:block">
                      <Money value={row.inCoins} className="font-semibold text-content" />
                      <span className="block text-xs text-content-tertiary">{t('usdtCustomers.dealsShort', { count: row.inDeals })}</span>
                    </span>
                    <span className="hidden text-sm md:block">
                      {row.outDeals > 0 ? (
                        <>
                          <Money value={row.outCoins} className="font-semibold text-content" />
                          <span className="block text-xs text-content-tertiary">{t('usdtCustomers.dealsShort', { count: row.outDeals })}</span>
                        </>
                      ) : (
                        <span className="text-content-tertiary">—</span>
                      )}
                    </span>
                    <span className="hidden text-sm font-semibold tabular-nums text-content md:block">{row.inDeals + row.outDeals}</span>
                    <span className="hidden text-xs text-content-secondary md:block">
                      {row.lastAt ? <DateText value={row.lastAt} relative /> : '—'}
                    </span>
                    <ChevronLeft className="hidden size-4 text-content-tertiary md:block" />
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-4 py-3 text-xs text-content-tertiary">
            <span>{t('usdtCustomers.showing', { shown: Math.min(shown, listed.length), total: listed.length })}</span>
            {shown < listed.length && (
              <button
                type="button"
                onClick={() => setShown((count) => count + PAGE)}
                className="rounded-full bg-surface-sunken px-4 py-1.5 text-sm font-medium text-content hover:bg-surface-hover"
              >
                {t('usdtCustomers.more')}
              </button>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

function Tile({ label, value, icon }: { label: string; value: React.ReactNode; icon: React.ReactNode }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-border-base bg-surface p-4 shadow-[var(--shadow-sm)]">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-content-secondary">{label}</p>
        <span className="text-content-tertiary [&>svg]:size-4">{icon}</span>
      </div>
      <p className="mt-2 break-words text-lg font-semibold tabular-nums text-content sm:text-xl">{value}</p>
    </div>
  );
}
