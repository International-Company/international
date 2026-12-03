'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button, Skeleton } from '@/ui/primitives';
import { Dialog, useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import { BASE_NAMES, BASES, figure, methodServes, rateFor, type Base } from '@/modules/remit-info/remit-info';
import { foldSearch, matchesSearch, regionOf, REGION_NAMES, REGIONS, searchRank, WORLD, type Region } from '@/modules/remit-info/world';
import type { InfoCountry } from '@/modules/remit-info/remit-info.service';
import { CalculatorCard } from './calculator';
import { Flag } from './flag';

type Way = 'all' | 'send' | 'receive' | 'stale';

/** Rates older than this are flagged on the box: a day-old price is a question to ask. */
export const STALE_MS = 24 * 3600_000;

export const isStale = (country: Pick<InfoCountry, 'ratesAt'>) =>
  !country.ratesAt || Date.now() - new Date(country.ratesAt).getTime() > STALE_MS;

export function ago(iso: string | null): string {
  if (!iso) return 'لم تُسعّر بعد';
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'الآن';
  if (minutes < 60) return `قبل ${minutes} د`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `قبل ${hours} س`;
  return `قبل ${Math.round(hours / 24)} يوم`;
}

/** The base the boxes show: the first one priced, shekel first. */
function headline(country: InfoCountry): Base | null {
  return BASES.find((base) => figure(country.rates[base].send) || figure(country.rates[base].receive)) ?? null;
}

const priced = (country: InfoCountry) =>
  BASES.some((base) => base !== country.currency && (rateFor(country.rates, base, 'SEND') !== null || rateFor(country.rates, base, 'RECEIVE') !== null));

const aliasesOf = (code: string) => WORLD.find((w) => w.code === code)?.aliases;

// The countries this browser opened last, for the way back to them. Only a
// convenience: storage that is blocked or empty simply shows none.
const RECENT_KEY = 'remit-info.recent';

function readRecent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((code) => typeof code === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function rememberCountry(code: string) {
  try {
    const list = [code, ...readRecent().filter((c) => c !== code)].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // Storage blocked: nothing to remember with.
  }
}

/**
 * The remittance desk's reference sheet: the countries the office deals with,
 * by region, found by typing any of their names, and beside them a calculator
 * that quotes any of them at its own prices.
 */
export function RemitInfoGrid({ manager }: { manager: boolean }) {
  const { t } = useLocale();
  const toast = useToast();
  const router = useRouter();
  const [countries, setCountries] = useState<InfoCountry[] | null>(null);
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState<Region | 'all'>('all');
  const [way, setWay] = useState<Way>('all');
  const [adding, setAdding] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [calcCode, setCalcCode] = useState<string>('');
  /** On a phone or tablet the two halves take turns: the countries, or the calculator. */
  const [pane, setPane] = useState<'countries' | 'calc'>('countries');
  const calcFor = (code: string) => {
    setCalcCode(code);
    setPane('calc');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const failure = useCallback(
    (cause: unknown) =>
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      ),
    [toast, t],
  );

  useEffect(() => {
    api
      .get<InfoCountry[]>('/api/remit-info')
      .then(setCountries)
      .catch((cause) => {
        setCountries([]);
        failure(cause);
      });
    setRecent(readRecent());
  }, [failure]);

  const list = countries ?? [];
  const pricedList = useMemo(() => list.filter(priced), [list]);

  // The calculator starts on the first country priced: the pinned come first.
  useEffect(() => {
    if (!calcCode && pricedList[0]) setCalcCode(pricedList[0].code);
  }, [pricedList, calcCode]);

  const open = (code: string) => {
    rememberCountry(code);
    router.push(`/counter/remit-info/${code.toLowerCase()}`);
  };

  const passesWay = (country: InfoCountry) => {
    const active = country.methods.filter((method) => method.active);
    if (way === 'send') return active.some((method) => methodServes(method, 'SEND'));
    if (way === 'receive') return active.some((method) => methodServes(method, 'RECEIVE'));
    if (way === 'stale') return isStale(country);
    return true;
  };

  /** What the grid shows: by rank while searching, by region otherwise. */
  const shown = useMemo(() => {
    const rows = list
      .map((country) => ({ country, rank: searchRank(query, { ...country, aliases: aliasesOf(country.code) }) }))
      .filter(({ country, rank }) => rank > 0 && passesWay(country) && (region === 'all' || regionOf(country.code) === region));
    if (foldSearch(query)) rows.sort((a, b) => b.rank - a.rank);
    return rows.map((row) => row.country);
    // passesWay reads `way`, listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, query, region, way]);

  const regions = useMemo(() => REGIONS.filter((r) => list.some((country) => regionOf(country.code) === r)), [list]);

  const counts = useMemo(() => {
    const serves = (direction: 'SEND' | 'RECEIVE') =>
      list.filter((c) => c.methods.some((m) => m.active && methodServes(m, direction))).length;
    return { all: list.length, send: serves('SEND'), receive: serves('RECEIVE'), stale: list.filter(isStale).length };
  }, [list]);

  const grouped = !foldSearch(query) && region === 'all' && regions.length > 1;
  const calcCountry = list.find((country) => country.code === calcCode) ?? null;
  const recentRows = recent.map((code) => list.find((country) => country.code === code)).filter(Boolean) as InfoCountry[];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border-subtle pb-4">
        <div>
          <h1 className="text-xl font-bold text-content">استعلام الحوالات</h1>
          <p className="mt-1 text-sm text-content-secondary">أسعار التصريف وطرق الإرسال والاستقبال لكل دولة.</p>
        </div>
        {manager && (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            إضافة دولة
          </Button>
        )}
      </div>

      {/* Below the wide screen the countries and the calculator are one tap apart, not a page of scrolling. */}
      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-2xl bg-surface-sunken p-1 ring-1 ring-border-subtle lg:hidden">
        {(
          [
            ['countries', 'الدول'],
            ['calc', 'حاسبة الحوالات'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={pane === key}
            onClick={() => setPane(key)}
            className={cn(
              'h-10 rounded-xl text-sm font-semibold transition-all',
              pane === key ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className={cn('min-w-0 space-y-4', pane !== 'countries' && 'hidden lg:block')}>
          <CountrySearch countries={list} query={query} onQuery={setQuery} onOpen={open} />

          {recentRows.length > 0 && !query && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="text-content-tertiary">آخر ما فُتح:</span>
              {recentRows.map((country) => (
                <button
                  key={country.code}
                  type="button"
                  onClick={() => open(country.code)}
                  className="text-content-secondary hover:text-content hover:underline"
                >
                  {country.nameAr}
                </button>
              ))}
            </div>
          )}

          <div className="space-y-2 border-b border-border-subtle">
            <Tabs
              value={region}
              onChange={setRegion}
              options={[
                { key: 'all' as const, label: 'كل الدول', count: list.length },
                ...regions.map((r) => ({
                  key: r,
                  label: REGION_NAMES[r],
                  count: list.filter((country) => regionOf(country.code) === r).length,
                })),
              ]}
            />
          </div>
          <div className="-mx-4 flex gap-x-4 overflow-x-auto px-4 text-xs [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:gap-y-1 sm:px-0">
            {(
              [
                ['all', 'الكل', counts.all],
                ['send', 'تقبل الإرسال', counts.send],
                ['receive', 'تقبل الاستقبال', counts.receive],
                ['stale', 'أسعار تحتاج تحديث', counts.stale],
              ] as const
            ).map(([key, label, count]) => (
              <label key={key} className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-content-secondary">
                <input type="radio" name="way" checked={way === key} onChange={() => setWay(key)} className="accent-[var(--color-primary)]" />
                {label} <span className="text-content-tertiary">({count})</span>
              </label>
            ))}
          </div>

          {countries === null ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-32 rounded-lg" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border-base py-14 text-center text-sm text-content-secondary">
              {manager ? 'لا دول بعد. أضف الدول التي يتعامل معها المكتب.' : 'لم تُضف أي دولة بعد.'}
            </div>
          ) : shown.length === 0 ? (
            <div className="py-14 text-center text-sm text-content-secondary">لا دولة تطابق البحث.</div>
          ) : grouped ? (
            regions.map((r) => {
              const rows = shown.filter((country) => regionOf(country.code) === r);
              if (rows.length === 0) return null;
              return (
                <Fragment key={r}>
                  <h2 className="pt-2 text-xs font-semibold text-content-tertiary">
                    {REGION_NAMES[r]} <span className="font-normal">({rows.length})</span>
                  </h2>
                  <BoxGrid rows={rows} onCalc={calcFor} />
                </Fragment>
              );
            })
          ) : (
            <BoxGrid rows={shown} onCalc={calcFor} />
          )}
        </div>

        <div className={cn('mx-auto w-full max-w-xl lg:sticky lg:top-4 lg:max-w-none', pane !== 'calc' && 'hidden lg:block')}>
          {calcCountry ? (
            <CalculatorCard
              key={calcCountry.code}
              country={calcCountry}
              title="حاسبة الحوالات"
              picker={
                <label className="block">
                  <span className="mb-1 block text-xs text-content-secondary">الدولة</span>
                  <select
                    value={calcCode}
                    onChange={(event) => setCalcCode(event.target.value)}
                    className="h-12 w-full rounded-2xl bg-surface px-4 text-base font-semibold text-content shadow-[var(--shadow-sm)] outline-none ring-1 ring-border-subtle focus:ring-primary"
                  >
                    {REGIONS.map((r) => {
                      const rows = pricedList.filter((country) => regionOf(country.code) === r);
                      if (rows.length === 0) return null;
                      return (
                        <optgroup key={r} label={REGION_NAMES[r]}>
                          {rows.map((country) => (
                            <option key={country.code} value={country.code}>
                              {country.nameAr} — {country.currencyAr}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  </select>
                </label>
              }
            />
          ) : (
            countries !== null && (
              <div className="rounded-lg border border-border-subtle bg-surface p-6 text-center text-sm text-content-tertiary">
                الحاسبة تعمل بعد تسعير دولة واحدة على الأقل.
              </div>
            )
          )}
        </div>
      </div>

      {manager && (
        <AddCountry
          open={adding}
          onClose={() => setAdding(false)}
          have={new Set(list.map((c) => c.code))}
          onAdded={(code) => {
            setAdding(false);
            open(code);
          }}
          onFailure={failure}
        />
      )}
    </div>
  );
}

function Tabs<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { key: T; label: string; count: number }[];
}) {
  return (
    <div className="-mb-px flex gap-5 overflow-x-auto text-sm [scrollbar-width:none]">
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          onClick={() => onChange(option.key)}
          className={cn(
            'shrink-0 whitespace-nowrap border-b-2 pb-2 transition-colors',
            value === option.key
              ? 'border-content font-semibold text-content'
              : 'border-transparent text-content-tertiary hover:text-content-secondary',
          )}
        >
          {option.label} <span className="text-xs text-content-tertiary">{option.count}</span>
        </button>
      ))}
    </div>
  );
}

/** Bold where what was typed matches the name, for the eye to land on. */
function Marked({ text, query }: { text: string; query: string }) {
  const wanted = query.trim();
  if (!wanted) return <>{text}</>;
  const at = text.toLowerCase().indexOf(wanted.toLowerCase());
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <b className="font-bold text-content">{text.slice(at, at + wanted.length)}</b>
      {text.slice(at + wanted.length)}
    </>
  );
}

/**
 * The search: as it is typed, the best matches open under it — the country's
 * name exactly, then names starting with it, then currencies and other names —
 * walked with the arrows and opened with Enter. «/» anywhere goes to it.
 */
function CountrySearch({
  countries,
  query,
  onQuery,
  onOpen,
}: {
  countries: InfoCountry[];
  query: string;
  onQuery: (query: string) => void;
  onOpen: (code: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key === '/' && !(target && /INPUT|TEXTAREA|SELECT/.test(target.tagName))) {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const matches = useMemo(() => {
    if (!foldSearch(query)) return [];
    return countries
      .map((country) => ({ country, rank: searchRank(query, { ...country, aliases: aliasesOf(country.code) }) }))
      .filter((row) => row.rank > 0)
      .sort((a, b) => b.rank - a.rank || a.country.nameAr.localeCompare(b.country.nameAr, 'ar'))
      .slice(0, 8)
      .map((row) => row.country);
  }, [countries, query]);

  useEffect(() => setActive(0), [query]);

  const showList = focused && matches.length > 0;

  return (
    <div className="relative">
      <div className="flex h-11 items-center rounded-lg border border-border-base bg-surface focus-within:border-primary">
        <input
          ref={inputRef}
          value={query}
          autoFocus
          role="combobox"
          aria-expanded={showList}
          aria-controls="remit-country-list"
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive((i) => Math.min(i + 1, matches.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((i) => Math.max(i - 1, 0));
            } else if (event.key === 'Enter' && matches[active]) {
              onOpen(matches[active].code);
            } else if (event.key === 'Escape') {
              onQuery('');
            }
          }}
          placeholder="ابحث عن دولة أو عملة"
          className="h-full min-w-0 flex-1 bg-transparent px-3 text-sm text-content outline-none placeholder:text-content-tertiary"
        />
        {query ? (
          <button type="button" onClick={() => onQuery('')} className="px-3 text-xs text-content-tertiary hover:text-content">
            مسح
          </button>
        ) : (
          <kbd className="me-3 hidden rounded sm:inline border border-border-base px-1.5 font-mono text-[10px] text-content-tertiary">/</kbd>
        )}
      </div>

      {showList && (
        <ul
          id="remit-country-list"
          role="listbox"
          className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-border-base bg-surface shadow-[var(--shadow-md)]"
        >
          {matches.map((country, i) => {
            const base = headline(country);
            const pair = base ? country.rates[base] : null;
            return (
              <li
                key={country.code}
                role="option"
                aria-selected={i === active}
                onMouseDown={(event) => {
                  event.preventDefault();
                  onOpen(country.code);
                }}
                onMouseEnter={() => setActive(i)}
                className={cn('flex cursor-pointer items-center gap-3 px-3 py-2', i === active && 'bg-surface-hover')}
              >
                <Flag code={country.code} className="h-5 w-7 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm text-content-secondary">
                    <Marked text={country.nameAr} query={query} />
                    <span className="text-xs text-content-tertiary">
                      {' '}
                      · <Marked text={country.nameEn} query={query} />
                    </span>
                  </div>
                  <div className="truncate text-xs text-content-tertiary">
                    {country.currencyAr} · {country.currency} · {REGION_NAMES[regionOf(country.code)]}
                  </div>
                </div>
                {pair && base && (
                  <div className="shrink-0 text-end font-mono text-xs text-content-secondary">
                    <div>
                      إرسال {pair.send || '—'} · استقبال {pair.receive || '—'}
                    </div>
                    <div className="text-[10px] text-content-tertiary">مقابل 1 {BASE_NAMES[base]}</div>
                  </div>
                )}
              </li>
            );
          })}
          <li className="border-t border-border-subtle px-3 py-1.5 text-[11px] text-content-tertiary">
            ↑ ↓ للتنقل · Enter للفتح · Esc للمسح
          </li>
        </ul>
      )}
    </div>
  );
}

function BoxGrid({ rows, onCalc }: { rows: InfoCountry[]; onCalc: (code: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {rows.map((country) => (
        <CountryBox key={country.code} country={country} onCalc={onCalc} />
      ))}
    </div>
  );
}

function CountryBox({ country, onCalc }: { country: InfoCountry; onCalc: (code: string) => void }) {
  const base = headline(country);
  const stale = isStale(country);
  const pair = base ? country.rates[base] : null;

  return (
    <div
      className={cn(
        'flex flex-col rounded-lg border border-border-subtle bg-surface transition-colors hover:border-content-tertiary',
        !country.active && 'opacity-60',
      )}
    >
      <Link href={`/counter/remit-info/${country.code.toLowerCase()}`} onClick={() => rememberCountry(country.code)} className="flex flex-col">
        <div className="flex items-center gap-2.5 p-3">
          <Flag code={country.code} className="h-6 w-9 shrink-0" />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-content">{country.nameAr}</div>
            <div className="truncate text-xs text-content-tertiary">
              {country.currencyAr} · {country.currency}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 border-t border-border-subtle text-center">
          <div className="border-e border-border-subtle px-2 py-2">
            <div className="text-[11px] text-content-tertiary">إرسال</div>
            <div className="font-mono text-sm font-semibold text-content">{pair && figure(pair.send) ? pair.send : '—'}</div>
          </div>
          <div className="px-2 py-2">
            <div className="text-[11px] text-content-tertiary">استقبال</div>
            <div className="font-mono text-sm font-semibold text-content">{pair && figure(pair.receive) ? pair.receive : '—'}</div>
          </div>
        </div>
      </Link>

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-border-subtle px-3 py-1.5 text-[11px] text-content-tertiary">
        <span className={cn('truncate', stale && 'text-warning-text')}>
          {base ? `1 ${BASE_NAMES[base]} · ${ago(country.ratesAt)}` : 'بلا أسعار'}
          {!country.active && ' · مخفية'}
        </span>
        {priced(country) && (
          <button type="button" onClick={() => onCalc(country.code)} className="shrink-0 text-content-secondary hover:text-content hover:underline">
            احسب
          </button>
        )}
      </div>
    </div>
  );
}

/** The world's countries to pick from, by rank as typed, the ones already on the sheet marked. */
function AddCountry({
  open,
  onClose,
  have,
  onAdded,
  onFailure,
}: {
  open: boolean;
  onClose: () => void;
  have: Set<string>;
  onAdded: (code: string) => void;
  onFailure: (cause: unknown) => void;
}) {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const list = useMemo(() => {
    if (!foldSearch(query)) return WORLD;
    return WORLD.filter((row) => matchesSearch(query, row))
      .map((row) => ({ row, rank: searchRank(query, row) }))
      .sort((a, b) => b.rank - a.rank)
      .map(({ row }) => row);
  }, [query]);

  const add = async (code: string) => {
    // Enter held down, or pressed twice, sends one request.
    if (busy !== null) return;
    if (have.has(code)) return onAdded(code);
    setBusy(code);
    try {
      await api.post('/api/remit-info', { code });
      onAdded(code);
    } catch (cause) {
      onFailure(cause);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="إضافة دولة" size="lg">
      <div className="space-y-3">
        <input
          value={query}
          autoFocus
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && list[0]) void add(list[0].code);
          }}
          placeholder="اسم الدولة أو العملة"
          className="h-10 w-full rounded-lg border border-border-base bg-surface px-3 text-sm text-content outline-none focus:border-primary"
        />
        <div className="max-h-[55vh] divide-y divide-border-subtle overflow-y-auto rounded-lg border border-border-subtle">
          {list.map((row) => (
            <button
              key={row.code}
              type="button"
              disabled={busy !== null}
              onClick={() => void add(row.code)}
              className="flex w-full items-center gap-3 px-3 py-2 text-start hover:bg-surface-hover disabled:opacity-60"
            >
              <Flag code={row.code} className="h-5 w-7 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-sm text-content">
                {row.nameAr} <span className="text-content-tertiary">— {row.nameEn}</span>
              </span>
              <span className="shrink-0 text-xs text-content-tertiary">{REGION_NAMES[regionOf(row.code)]}</span>
              <span className="w-10 shrink-0 font-mono text-xs text-content-tertiary">{row.currency}</span>
              <span className="w-12 shrink-0 text-end text-xs text-content-tertiary">
                {have.has(row.code) ? 'مضافة' : busy === row.code ? '…' : ''}
              </span>
            </button>
          ))}
          {list.length === 0 && <div className="py-6 text-center text-sm text-content-tertiary">لا نتائج</div>}
        </div>
      </div>
    </Dialog>
  );
}
