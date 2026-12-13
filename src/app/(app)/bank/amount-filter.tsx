'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ChevronDown, Coins, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { cn } from '@/ui/utils';
import { remainingOf } from './parts';
import type { Line } from './desk-types';

export type AmountOrder = 'oldest' | 'largest' | 'smallest';

/** What the desk's list is narrowed to by its sums, and the order it is read in. */
export interface AmountRange {
  /** One currency, or every one. */
  currency: string | null;
  /** As typed: empty is no bound. */
  min: string;
  max: string;
  /** Sent in part: judged by what is left of it, not by its whole sum. */
  left: boolean;
  order: AmountOrder;
}

export const NO_AMOUNT: AmountRange = { currency: null, min: '', max: '', left: false, order: 'oldest' };

const UNIT: Record<string, string> = { ILS: '₪', USD: '$', JOD: 'JD', EUR: '€', USDT: 'USDT' };
const SCALE = 100_000_000n;
const PRESETS: { min: string; max: string; key: 'under' | 'small' | 'mid' | 'over' }[] = [
  { min: '', max: '500', key: 'under' },
  { min: '500', max: '2000', key: 'small' },
  { min: '2000', max: '5000', key: 'mid' },
  { min: '5000', max: '', key: 'over' },
];

/** A figure as typed — Arabic digits, commas — as the list's scaled amounts are; null when none. */
export function scaledOf(typed: string): bigint | null {
  const plain = typed
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[٫]/g, '.')
    .replace(/[,\s،]/g, '');
  if (!/^\d+(\.\d{0,8})?$/.test(plain)) return null;
  const [whole, fraction = ''] = plain.split('.');
  return BigInt(whole!) * SCALE + BigInt(fraction.padEnd(8, '0'));
}

export function amountActive(range: AmountRange): boolean {
  return Boolean(range.currency || scaledOf(range.min) !== null || scaledOf(range.max) !== null);
}

/** The sum a transfer is judged and ordered by: what is left of it, when asked and sent in part. */
export function figureOf(line: Line, range: AmountRange): bigint {
  return range.left && line.paid ? remainingOf(line.amount, line.paid) : BigInt(line.amount || '0');
}

export function amountMatches(line: Line, range: AmountRange): boolean {
  if (range.currency && line.currency !== range.currency) return false;
  const min = scaledOf(range.min);
  const max = scaledOf(range.max);
  if (min === null && max === null) return true;
  const figure = figureOf(line, range);
  return (min === null || figure >= min) && (max === null || figure <= max);
}

const shown = (typed: string) => {
  const value = scaledOf(typed);
  if (value === null) return '';
  const whole = value / SCALE;
  const fraction = (value % SCALE).toString().padStart(8, '0').replace(/0+$/, '').slice(0, 2);
  return whole.toLocaleString('en-US') + (fraction ? `.${fraction}` : '');
};

/** The filter as it reads on its button, in words: «₪ من 1,000 إلى 5,000», «أكثر من 5,000», «$». */
function labelOf(range: AmountRange, t: ReturnType<typeof useLocale>['t']): string {
  const unit = range.currency ? (UNIT[range.currency] ?? range.currency) : '';
  const min = shown(range.min);
  const max = shown(range.max);
  const span =
    min && max
      ? t('bankAmount.between', { min, max })
      : min
        ? t('bankAmount.atLeast', { min })
        : max
          ? t('bankAmount.atMost', { max })
          : '';
  return [unit, span].filter(Boolean).join(' ');
}

/**
 * The desk's list narrowed by its sums: one currency, a lower and an upper
 * bound — or a step picked at once — judged on what is left of a transfer sent
 * in part when asked, and the list read largest or smallest first.
 */
export function AmountFilter({
  value,
  onChange,
  currencies,
}: {
  value: AmountRange;
  onChange: (next: AmountRange) => void;
  /** The currencies on the desk now: only those are offered. */
  currencies: string[];
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  /**
   * Where the panel stands on a wider screen: under the button, floating over
   * the page, so a short list's card does not cut it off.
   */
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const PANEL = 352;

  useEffect(() => {
    if (!open) return;
    const measure = () => {
      const rect = box.current?.getBoundingClientRect();
      if (!rect) return;
      // Its end under the button's end, kept inside the window.
      const left = Math.min(Math.max(8, rect.left), window.innerWidth - PANEL - 8);
      setPlace({ top: rect.bottom + 8, left });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const active = amountActive(value);
  const ordered = value.order !== 'oldest';
  const set = (change: Partial<AmountRange>) => onChange({ ...value, ...change });
  const label = labelOf(value, t);
  const pill = (on: boolean) =>
    cn(
      'inline-flex h-9 items-center justify-center rounded-lg px-3 text-sm font-semibold ring-1 transition-colors',
      on ? 'bg-primary text-white ring-primary' : 'text-content-secondary ring-border-subtle hover:bg-surface-sunken',
    );

  return (
    <div ref={box} className="relative">
      <div
        className={cn(
          'inline-flex h-10 items-center rounded-xl ring-1 transition-colors',
          active || ordered ? 'bg-primary-subtle text-primary-text ring-primary/30' : 'bg-surface-sunken text-content ring-border-subtle hover:ring-primary/40',
        )}
      >
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
          className="inline-flex h-full items-center gap-2 ps-3 pe-2 text-sm font-semibold"
        >
          <Coins className="size-4 shrink-0" />
          <span className="max-w-[13rem] truncate tabular-nums">
            {active ? label : t('bankAmount.title')}
          </span>
          {ordered && (
            <span className="rounded-full bg-primary px-1.5 text-[11px] font-bold text-white">
              {t(value.order === 'largest' ? 'bankAmount.largestShort' : 'bankAmount.smallestShort')}
            </span>
          )}
          {!(active || ordered) && <ChevronDown className={cn('size-4 shrink-0 opacity-60 transition-transform', open && 'rotate-180')} />}
        </button>
        {(active || ordered) && (
          <button
            type="button"
            onClick={() => onChange(NO_AMOUNT)}
            aria-label={t('bankAmount.clear')}
            className="inline-flex h-full items-center pe-2.5 ps-1 opacity-70 hover:opacity-100"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {open && (
        <>
          {/* On a phone the panel rises from the bottom, over a dimmed page. */}
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-30 bg-black/30 sm:hidden"
          />
          <div
            style={place ? ({ '--top': `${place.top}px`, '--left': `${place.left}px` } as CSSProperties) : undefined}
            className="fixed inset-x-0 bottom-0 z-40 max-h-[85dvh] overflow-y-auto rounded-t-2xl bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-12px_40px_-12px_rgb(15_23_42/0.35)] ring-1 ring-border-subtle sm:bottom-auto sm:left-[var(--left)] sm:right-auto sm:top-[var(--top)] sm:max-h-[calc(100dvh-var(--top)-1rem)] sm:w-[22rem] sm:rounded-2xl sm:pb-0 sm:shadow-[0_18px_48px_-12px_rgb(15_23_42/0.35)]"
          >
            <div className="flex items-center justify-between border-b border-border-subtle px-4 py-2.5">
              <span className="text-sm font-bold text-content">{t('bankAmount.title')}</span>
              {(active || ordered) && (
                <button
                  type="button"
                  onClick={() => onChange(NO_AMOUNT)}
                  className="text-xs font-semibold text-content-tertiary hover:text-danger-text"
                >
                  {t('bankAmount.clear')}
                </button>
              )}
            </div>

            <div className="space-y-4 p-4">
              {/* The currency: only those on the desk. */}
              {currencies.length > 1 && (
                <section className="space-y-2">
                  <p className="text-xs font-semibold text-content-tertiary">{t('bankAmount.currency')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" className={pill(!value.currency)} onClick={() => set({ currency: null })}>
                      {t('bankAmount.allCurrencies')}
                    </button>
                    {currencies.map((currency) => (
                      <button
                        key={currency}
                        type="button"
                        className={pill(value.currency === currency)}
                        onClick={() => set({ currency: value.currency === currency ? null : currency })}
                      >
                        {UNIT[currency] ?? currency}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* From … to: either alone is a bound on one side. */}
              <section className="space-y-2">
                <p className="text-xs font-semibold text-content-tertiary">{t('bankAmount.range')}</p>
                <div className="flex items-center gap-2">
                  <input
                    dir="ltr"
                    inputMode="decimal"
                    value={value.min}
                    onChange={(event) => set({ min: event.target.value })}
                    placeholder={t('bankAmount.from')}
                    aria-label={t('bankAmount.from')}
                    className="h-10 w-full min-w-0 rounded-xl bg-surface-sunken px-3 text-center text-sm font-semibold tabular-nums text-content outline-none ring-1 ring-border-subtle focus:ring-primary"
                  />
                  <span className="text-content-tertiary">–</span>
                  <input
                    dir="ltr"
                    inputMode="decimal"
                    value={value.max}
                    onChange={(event) => set({ max: event.target.value })}
                    placeholder={t('bankAmount.to')}
                    aria-label={t('bankAmount.to')}
                    className="h-10 w-full min-w-0 rounded-xl bg-surface-sunken px-3 text-center text-sm font-semibold tabular-nums text-content outline-none ring-1 ring-border-subtle focus:ring-primary"
                  />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {PRESETS.map((preset) => {
                    const on = value.min === preset.min && value.max === preset.max;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        className={pill(on)}
                        onClick={() => set(on ? { min: '', max: '' } : { min: preset.min, max: preset.max })}
                      >
                        {t(`bankAmount.preset.${preset.key}`)}
                      </button>
                    );
                  })}
                </div>
                <label className="flex cursor-pointer items-start gap-2 pt-1 text-sm text-content-secondary">
                  <input
                    type="checkbox"
                    checked={value.left}
                    onChange={(event) => set({ left: event.target.checked })}
                    className="mt-0.5 size-4 accent-[var(--color-primary)]"
                  />
                  <span>
                    {t('bankAmount.byLeft')}
                    <span className="block text-[11px] text-content-tertiary">{t('bankAmount.byLeftHint')}</span>
                  </span>
                </label>
              </section>

              {/* The order the list is read in. */}
              <section className="space-y-2">
                <p className="text-xs font-semibold text-content-tertiary">{t('bankAmount.order')}</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['oldest', 'largest', 'smallest'] as const).map((order) => (
                    <button key={order} type="button" className={pill(value.order === order)} onClick={() => set({ order })}>
                      {t(`bankAmount.${order}`)}
                    </button>
                  ))}
                </div>
              </section>

              <button
                type="button"
                onClick={() => setOpen(false)}
                className="h-10 w-full rounded-xl bg-primary text-sm font-bold text-white hover:opacity-90 sm:hidden"
              >
                {t('bankAmount.done')}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
