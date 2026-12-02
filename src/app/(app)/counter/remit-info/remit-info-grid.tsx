'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button, Skeleton } from '@/ui/primitives';
import { Dialog, useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import { BASE_NAMES, BASES, figure, methodServes, type Base } from '@/modules/remit-info/remit-info';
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
 * deals with, its rates at a glance, found by typing any of its names —
 * Arabic or English, the currency's name or code. Enter opens the first found.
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

  // «/» anywhere on the page goes to the search.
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

  const filters: { key: Filter; label: string; count: number }[] = [
    { key: 'all', label: 'الكل', count: counts.all },
    { key: 'send', label: 'إرسال', count: counts.send },
    { key: 'receive', label: 'استقبال', count: counts.receive },
    { key: 'stale', label: 'أسعار تحتاج تحديث', count: counts.stale },
  ];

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

      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={searchRef}
          value={query}
          autoFocus
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && shown[0]) open(shown[0].code);
            if (event.key === 'Escape') setQuery('');
          }}
          placeholder="بحث باسم الدولة أو العملة"
          className="h-10 w-full rounded-lg border border-border-base bg-surface px-3 text-sm text-content outline-none placeholder:text-content-tertiary focus:border-primary sm:max-w-sm"
        />
        <div className="flex flex-wrap gap-4 text-sm">
          {filters.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setFilter(item.key)}
              className={cn(
                'border-b-2 pb-1 transition-colors',
                filter === item.key
                  ? 'border-content font-semibold text-content'
                  : 'border-transparent text-content-tertiary hover:text-content-secondary',
              )}
            >
              {item.label} <span className="text-content-tertiary">({item.count})</span>
            </button>
          ))}
        </div>
      </div>

      {countries === null ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="h-32 rounded-lg" />
          ))}
        </div>
      ) : countries.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border-base py-14 text-center text-sm text-content-secondary">
          {manager ? 'لا دول بعد. أضف الدول التي يتعامل معها المكتب.' : 'لم تُضف أي دولة بعد.'}
        </div>
      ) : shown.length === 0 ? (
        <div className="py-14 text-center text-sm text-content-secondary">لا نتائج لـ «{query}»</div>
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
  const stale = isStale(country);
  const pair = base ? country.rates[base] : null;

  return (
    <Link
      href={`/counter/remit-info/${country.code.toLowerCase()}`}
      className={cn(
        'flex flex-col rounded-lg border border-border-subtle bg-surface transition-colors hover:border-content-tertiary',
        !country.active && 'opacity-60',
      )}
    >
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

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-border-subtle px-3 py-1.5 text-[11px] text-content-tertiary">
        <span className="truncate">
          {base ? `مقابل 1 ${BASE_NAMES[base]}` : 'بلا أسعار'}
          {country.pinned && ' · مثبّتة'}
          {!country.active && ' · مخفية'}
        </span>
        <span className={cn('shrink-0 whitespace-nowrap', stale && 'text-warning-text')}>{ago(country.ratesAt)}</span>
      </div>
    </Link>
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
              <span className="shrink-0 font-mono text-xs text-content-tertiary">{row.currency}</span>
              <span className="w-14 shrink-0 text-end text-xs text-content-tertiary">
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
