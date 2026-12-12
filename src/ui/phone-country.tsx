'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { normalizeDigits } from '@/core/money/money';
import { searchRank, WORLD } from '@/modules/remit-info/world';
import { countryOfNumber, DIAL_CODES, flagOf, internationalNumber } from '@/modules/remit-info/dial-codes';
import { cn } from '@/ui/utils';

/** The two the office writes to most, always at the head of the list. */
const FIRST = ['PS', 'IL'];

/** Israel is named as such here: this is a telephone code, not a place to send money. */
const NAMED: Record<string, { ar: string; en: string }> = { IL: { ar: 'إسرائيل', en: 'Israel' } };

interface Country {
  code: string;
  nameAr: string;
  nameEn: string;
  dial: string;
  currency: string;
  aliases: string[];
}

const COUNTRIES: Country[] = (() => {
  const rows = WORLD.filter((row) => DIAL_CODES[row.code]).map((row) => ({
    code: row.code,
    nameAr: NAMED[row.code]?.ar ?? row.nameAr,
    nameEn: NAMED[row.code]?.en ?? row.nameEn,
    dial: DIAL_CODES[row.code]!,
    currency: row.currency,
    aliases: [...(row.aliases ?? []), row.nameAr],
  }));
  const head = FIRST.map((code) => rows.find((row) => row.code === code)!).filter(Boolean);
  const rest = rows.filter((row) => !FIRST.includes(row.code)).sort((a, b) => a.nameAr.localeCompare(b.nameAr, 'ar'));
  return [...head, ...rest];
})();

/**
 * A telephone number with its country: the flag and code on one side, picked
 * from a list searched by any name, code or calling code; the number itself on
 * the other. Hands back the whole number, international (+970599123456).
 *
 * A number pasted whole — +972…, 00962… — moves the country to its own.
 */
export function PhoneWithCountry({
  onChange,
  initialCountry = 'PS',
  autoFocus,
  id,
}: {
  /** The whole number, international; empty while nothing is typed. */
  onChange: (international: string) => void;
  initialCountry?: string;
  autoFocus?: boolean;
  id?: string;
}) {
  const { t, locale } = useLocale();
  const [country, setCountry] = useState(initialCountry);
  const [local, setLocal] = useState('');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const number = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const picked = COUNTRIES.find((row) => row.code === country) ?? COUNTRIES[0]!;
  const nameOf = (row: Country) => (locale === 'ar' ? row.nameAr : row.nameEn);

  const shown = useMemo(() => {
    const wanted = normalizeDigits(query).trim().replace(/^\+|^00/, '');
    if (!wanted) return COUNTRIES;
    // A calling code typed: the countries it is, nearest first.
    if (/^\d+$/.test(wanted)) {
      return COUNTRIES.filter((row) => row.dial.startsWith(wanted)).sort((a, b) => a.dial.length - b.dial.length);
    }
    return COUNTRIES.map((row) => ({ row, rank: searchRank(wanted, row) }))
      .filter((entry) => entry.rank > 0)
      .sort((a, b) => b.rank - a.rank)
      .map((entry) => entry.row);
  }, [query]);

  useEffect(() => {
    onChange(internationalNumber(country, local));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country, local]);

  // Opened: the search ready to type into; closed by a click elsewhere.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    requestAnimationFrame(() => search.current?.focus());
    const away = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (row: Country) => {
    setCountry(row.code);
    setOpen(false);
    requestAnimationFrame(() => number.current?.focus());
  };

  const typed = (raw: string) => {
    const value = normalizeDigits(raw).replace(/[^\d+\s-]/g, '');
    const digits = value.replace(/\D/g, '');
    // Written whole, with its own code: the country follows it and the code comes off.
    const whole = value.trim().startsWith('+') ? digits : value.trim().startsWith('00') ? digits.slice(2) : null;
    if (whole !== null && whole.length >= 4) {
      const found = DIAL_CODES[country] && whole.startsWith(DIAL_CODES[country]!) ? country : countryOfNumber(whole);
      if (found) {
        setCountry(found);
        setLocal(whole.slice(DIAL_CODES[found]!.length));
        return;
      }
    }
    setLocal(value);
  };

  return (
    <div ref={box} className="relative">
      <div
        dir="ltr"
        className="flex h-11 items-stretch overflow-hidden rounded-xl bg-surface ring-1 ring-border-subtle focus-within:ring-2 focus-within:ring-primary"
      >
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={t('phoneCountry.pick')}
          className="flex shrink-0 items-center gap-1.5 border-e border-border-subtle bg-surface-sunken px-3 text-sm font-semibold text-content hover:bg-surface-sunken/70"
        >
          <span className="text-lg leading-none" aria-hidden>
            {flagOf(picked.code)}
          </span>
          <span className="tabular-nums">+{picked.dial}</span>
          <ChevronDown className={cn('size-4 text-content-tertiary transition-transform', open && 'rotate-180')} />
        </button>
        <input
          ref={number}
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="off"
          autoFocus={autoFocus}
          value={local}
          onChange={(event) => typed(event.target.value)}
          placeholder={picked.code === 'PS' || picked.code === 'IL' ? '599 123 456' : ''}
          className="min-w-0 flex-1 bg-transparent px-3 text-base font-semibold tabular-nums tracking-wide text-content outline-none placeholder:font-normal placeholder:text-content-tertiary"
        />
      </div>

      {open && (
        <div className="mt-1.5 overflow-hidden rounded-xl bg-surface shadow-[var(--shadow-md)] ring-1 ring-border-subtle">
          <div className="flex items-center gap-2 border-b border-border-subtle px-3">
            <Search className="size-4 shrink-0 text-content-tertiary" />
            <input
              ref={search}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setActive((current) => Math.min(current + 1, shown.length - 1));
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setActive((current) => Math.max(current - 1, 0));
                } else if (event.key === 'Enter') {
                  event.preventDefault();
                  if (shown[active]) choose(shown[active]);
                } else if (event.key === 'Escape') {
                  event.stopPropagation();
                  setOpen(false);
                }
              }}
              placeholder={t('phoneCountry.search')}
              aria-label={t('phoneCountry.search')}
              className="h-11 min-w-0 flex-1 bg-transparent text-sm text-content outline-none placeholder:text-content-tertiary"
            />
          </div>
          <ul ref={list} role="listbox" className="max-h-56 overflow-y-auto py-1">
            {shown.length === 0 ? (
              <li className="px-3 py-6 text-center text-sm text-content-tertiary">{t('phoneCountry.none')}</li>
            ) : (
              shown.map((row, index) => (
                <li
                  key={row.code}
                  data-index={index}
                  role="option"
                  aria-selected={row.code === country}
                  onMouseEnter={() => setActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(row)}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 px-3 py-2 text-sm',
                    index === active ? 'bg-surface-sunken' : '',
                    !query && index === FIRST.length - 1 && 'mb-1 border-b border-border-subtle pb-2.5',
                  )}
                >
                  <span className="text-lg leading-none" aria-hidden>
                    {flagOf(row.code)}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium text-content">{nameOf(row)}</span>
                  <span dir="ltr" className="shrink-0 tabular-nums text-content-tertiary">
                    +{row.dial}
                  </span>
                  <Check className={cn('size-4 shrink-0 text-primary', row.code === country ? 'opacity-100' : 'opacity-0')} />
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
