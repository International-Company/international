'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDownLeft, ArrowUpRight, Clock, EyeOff, Globe2, Pin, Plus, Search, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button, EmptyState, Skeleton } from '@/ui/primitives';
import { Dialog, useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import { BASE_NAMES, BASES, figure, inverseOf, methodServes, type Base } from '@/modules/remit-info/remit-info';
import { matchesSearch, WORLD } from '@/modules/remit-info/world';
import type { InfoCountry } from '@/modules/remit-info/remit-info.service';
import { Flag } from './flag';

type Filter = 'all' | 'send' | 'receive' | 'stale';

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

/**
 * The remittance desk's reference sheet: a box for each country the office
 * deals with, its rates against the shekel at a glance, found by typing any of
 * its names — Arabic or English, the currency's name or code. Enter opens the
 * first one found.
 */
export function RemitInfoGrid({ manager }: { manager: boolean }) {
  const { t } = useLocale();
  const toast = useToast();
  const router = useRouter();
  const [countries, setCountries] = useState<InfoCountry[] | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const failure = useCallback(
    (cause: unknown) =>
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      ),
    [toast, t],
  );

  const load = useCallback(() => {
    api
      .get<InfoCountry[]>('/api/remit-info')
      .then(setCountries)
      .catch((cause) => {
        setCountries([]);
        failure(cause);
      });
  }, [failure]);

  useEffect(load, [load]);

  // «/» anywhere on the page goes to the search, as on the other desks.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key === '/' && !(target && /INPUT|TEXTAREA|SELECT/.test(target.tagName))) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const shown = useMemo(() => {
    if (!countries) return [];
    return countries.filter((country) => {
      if (!matchesSearch(query, { ...country, aliases: WORLD.find((w) => w.code === country.code)?.aliases })) return false;
      const active = country.methods.filter((method) => method.active);
      if (filter === 'send') return active.some((method) => methodServes(method, 'SEND'));
      if (filter === 'receive') return active.some((method) => methodServes(method, 'RECEIVE'));
      if (filter === 'stale') return isStale(country);
      return true;
    });
  }, [countries, query, filter]);

  const counts = useMemo(() => {
    const list = countries ?? [];
    const serves = (direction: 'SEND' | 'RECEIVE') =>
      list.filter((c) => c.methods.some((m) => m.active && methodServes(m, direction))).length;
    return { all: list.length, send: serves('SEND'), receive: serves('RECEIVE'), stale: list.filter(isStale).length };
  }, [countries]);

  const open = (code: string) => router.push(`/counter/remit-info/${code.toLowerCase()}`);

  const filters: { key: Filter; label: string; count: number; tone?: string }[] = [
    { key: 'all', label: 'الكل', count: counts.all },
    { key: 'send', label: 'للإرسال', count: counts.send },
    { key: 'receive', label: 'للاستقبال', count: counts.receive },
    { key: 'stale', label: 'أسعار قديمة', count: counts.stale, tone: 'warning' },
  ];

  return (
    <div className="space-y-4">
      {/* The page's head: what it is, and the search that is the way in. */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary to-primary-hover p-4 text-white shadow-[var(--shadow-md)] sm:p-6">
        <Globe2 className="pointer-events-none absolute -end-6 -top-6 size-40 text-white/10" />
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold sm:text-2xl">استعلام الحوالات</h1>
            <p className="mt-1 text-sm text-white/80">
              أسعار التصريف وطرق الإرسال والاستقبال لكل دولة، وماكينة حساب بأسعار المكتب.
            </p>
          </div>
          {manager && (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white/15 px-3 text-xs font-bold text-white ring-1 ring-white/25 hover:bg-white/25"
            >
              <Plus className="size-4" />
              إضافة دولة
            </button>
          )}
        </div>
        <div className="relative mt-4">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-content-tertiary" />
          <input
            ref={searchRef}
            value={query}
            autoFocus
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && shown[0]) open(shown[0].code);
              if (event.key === 'Escape') setQuery('');
            }}
            placeholder="ابحث عن دولة أو عملة… مصر، Turkey، دينار، EGP"
            className="h-12 w-full rounded-xl bg-surface ps-11 pe-10 text-base text-content shadow-sm outline-none ring-2 ring-transparent placeholder:text-content-tertiary focus:ring-white/60"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="مسح"
              className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-content-tertiary hover:bg-surface-hover"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {filters.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setFilter(item.key)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-bold ring-1 transition-colors',
              filter === item.key
                ? 'bg-primary text-white ring-primary'
                : 'bg-surface text-content-secondary ring-border-subtle hover:bg-surface-hover',
            )}
          >
            {item.label}
            <span
              className={cn(
                'rounded-full px-1.5 text-[10px]',
                filter === item.key
                  ? 'bg-white/20'
                  : item.tone === 'warning' && item.count > 0
                    ? 'bg-warning-subtle text-warning-text'
                    : 'bg-surface-sunken',
              )}
            >
              {item.count}
            </span>
          </button>
        ))}
      </div>

      {countries === null ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="h-36 rounded-2xl" />
          ))}
        </div>
      ) : countries.length === 0 ? (
        <EmptyState
          title="لا دول بعد"
          description={manager ? 'أضف الدول التي يتعامل معها المكتب، ثم ضع أسعارها وطرقها.' : 'لم يُضف المدير أي دولة بعد.'}
          action={manager ? <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>إضافة دولة</Button> : undefined}
        />
      ) : shown.length === 0 ? (
        <EmptyState title="لا نتائج" description={`لا دولة تطابق «${query}»`} />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {shown.map((country) => (
            <CountryBox key={country.code} country={country} />
          ))}
        </div>
      )}

      {manager && (
        <AddCountry
          open={adding}
          onClose={() => setAdding(false)}
          have={new Set((countries ?? []).map((c) => c.code))}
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

function CountryBox({ country }: { country: InfoCountry }) {
  const base = headline(country);
  const active = country.methods.filter((method) => method.active);
  const sends = active.some((method) => methodServes(method, 'SEND'));
  const receives = active.some((method) => methodServes(method, 'RECEIVE'));
  const stale = isStale(country);
  const pair = base ? country.rates[base] : null;

  return (
    <Link
      href={`/counter/remit-info/${country.code.toLowerCase()}`}
      className={cn(
        'group relative flex flex-col gap-2 rounded-2xl bg-surface p-3 shadow-[var(--shadow-sm)] ring-1 ring-border-subtle transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-md)] hover:ring-primary',
        !country.active && 'opacity-60',
      )}
    >
      <div className="flex items-start gap-2.5">
        <Flag code={country.code} className="h-8 w-11 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-sm font-extrabold text-content">{country.nameAr}</span>
            {country.pinned && <Pin className="size-3 shrink-0 text-primary-text" />}
            {!country.active && <EyeOff className="size-3 shrink-0 text-content-tertiary" />}
          </div>
          <div className="truncate text-[11px] text-content-tertiary">
            {country.currencyAr} · <span className="font-mono">{country.currency}</span>
          </div>
        </div>
      </div>

      {pair && base ? (
        <div className="grid grid-cols-2 gap-1.5 text-center">
          <RateCell label="إرسال" value={pair.send} base={base} currency={country.currency} />
          <RateCell label="استقبال" value={pair.receive} base={base} currency={country.currency} />
        </div>
      ) : (
        <div className="rounded-lg bg-surface-sunken py-2 text-center text-[11px] text-content-tertiary">لا أسعار بعد</div>
      )}

      <div className="mt-auto flex items-center justify-between gap-1 text-[10px]">
        <div className="flex gap-1">
          {sends && (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-primary-subtle px-1.5 py-0.5 font-bold text-primary-text">
              <ArrowUpRight className="size-3" />
              إرسال
            </span>
          )}
          {receives && (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-success-subtle px-1.5 py-0.5 font-bold text-success-text">
              <ArrowDownLeft className="size-3" />
              استقبال
            </span>
          )}
        </div>
        <span
          className={cn('inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap', stale ? 'font-bold text-warning-text' : 'text-content-tertiary')}
          title={country.ratesAt ? new Date(country.ratesAt).toLocaleString('ar') : undefined}
        >
          <Clock className="size-3" />
          {ago(country.ratesAt)}
        </span>
      </div>
    </Link>
  );
}

function RateCell({ label, value, base, currency }: { label: string; value: string; base: Base; currency: string }) {
  const priced = figure(value) !== null;
  return (
    <div className="rounded-lg bg-surface-sunken px-1 py-1.5" title={priced ? `1 ${currency} = ${inverseOf(value)} ${base}` : undefined}>
      <div className="text-[10px] text-content-tertiary">
        {label} · 1 {BASE_NAMES[base]}
      </div>
      <div className={cn('font-mono text-sm font-extrabold', priced ? 'text-content' : 'text-content-tertiary')}>
        {priced ? value : '—'}
      </div>
    </div>
  );
}

/** The world's countries to pick from, the ones already on the sheet marked. */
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
  const list = useMemo(() => WORLD.filter((row) => matchesSearch(query, row)), [query]);

  const add = async (code: string) => {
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
    <Dialog open={open} onClose={onClose} title="إضافة دولة" description="اختر الدولة، ثم ضع أسعارها وطرق الإرسال والاستقبال فيها." size="lg">
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-content-tertiary" />
          <input
            value={query}
            autoFocus
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && list[0]) void add(list[0].code);
            }}
            placeholder="اسم الدولة أو العملة"
            className="h-11 w-full rounded-xl bg-surface-sunken ps-9 pe-3 text-sm text-content outline-none ring-1 ring-border-subtle focus:ring-primary"
          />
        </div>
        <div className="grid max-h-[55vh] grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
          {list.map((row) => (
            <button
              key={row.code}
              type="button"
              disabled={busy !== null}
              onClick={() => void add(row.code)}
              className="flex items-center gap-2.5 rounded-xl p-2 text-start ring-1 ring-border-subtle hover:bg-surface-hover disabled:opacity-60"
            >
              <Flag code={row.code} className="h-6 w-8 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold text-content">{row.nameAr}</div>
                <div className="truncate text-[11px] text-content-tertiary">
                  {row.nameEn} · {row.currencyAr} <span className="font-mono">{row.currency}</span>
                </div>
              </div>
              {have.has(row.code) ? (
                <span className="shrink-0 rounded-full bg-success-subtle px-2 py-0.5 text-[10px] font-bold text-success-text">مضافة</span>
              ) : busy === row.code ? (
                <span className="shrink-0 text-[10px] text-content-tertiary">…</span>
              ) : (
                <Plus className="size-4 shrink-0 text-content-tertiary" />
              )}
            </button>
          ))}
          {list.length === 0 && <div className="py-6 text-center text-sm text-content-tertiary">لا نتائج</div>}
        </div>
      </div>
    </Dialog>
  );
}
