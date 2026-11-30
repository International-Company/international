'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/ui/utils';

export type Area = 'DUPLICATE' | 'AMOUNT' | 'RATE' | 'RECEIPT';
export type GradeKey = 'EXCELLENT' | 'VERY_GOOD' | 'GOOD' | 'WATCH' | 'RISK' | 'NONE';

export const AREA_AR: Record<Area, string> = { DUPLICATE: 'التكرار', AMOUNT: 'المبالغ', RATE: 'أسعار الصرف', RECEIPT: 'إشعارات الواتساب' };
export const AREA_EN: Record<Area, string> = { DUPLICATE: 'Repeats', AMOUNT: 'Amounts', RATE: 'Rates', RECEIPT: 'Receipts' };
export const AREA_KEYS: Area[] = ['DUPLICATE', 'AMOUNT', 'RATE', 'RECEIPT'];

export const GRADE_STYLE: Record<GradeKey, string> = {
  EXCELLENT: 'bg-success-subtle text-success-text',
  VERY_GOOD: 'bg-success-subtle text-success-text',
  GOOD: 'bg-primary-subtle text-primary-text',
  WATCH: 'bg-warning-subtle text-warning-text',
  RISK: 'bg-danger-subtle text-danger-text',
  NONE: 'bg-surface-sunken text-content-tertiary',
};

export const UNIT: Record<string, string> = { ILS: '₪', USD: '$', JOD: 'د.أ', EUR: '€', USDT: 'USDT' };
export const figure = (scaled: string) => (Number(BigInt(scaled)) / 1e8).toLocaleString('en-US', { maximumFractionDigits: 0 });

export const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' }).format(new Date()).slice(0, 7);
export const shiftMonth = (month: string, by: number) => {
  const [year = 1970, number = 1] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, number - 1 + by, 1));
  return date.toISOString().slice(0, 7);
};
/** "2026-11-04" as "4/11". */
export const shortDay = (day: string) => `${Number(day.slice(8))}/${Number(day.slice(5, 7))}`;
export const monthName = (month: string, ar: boolean) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString(ar ? 'ar-EG' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function MonthPicker({ month, onChange, ar, dark }: { month: string; onChange: (month: string) => void; ar: boolean; dark?: boolean }) {
  const last = month >= thisMonth();
  return (
    <div className={cn('flex items-center gap-1 rounded-xl p-1 ring-1', dark ? 'bg-white/10 ring-white/15' : 'bg-surface ring-border-subtle')}>
      <button type="button" className={cn('grid size-8 place-items-center rounded-lg', dark ? 'hover:bg-white/15' : 'hover:bg-surface-sunken')} onClick={() => onChange(shiftMonth(month, -1))} aria-label="−1">
        <ChevronRight className="size-4 ltr:rotate-180" />
      </button>
      <span className="min-w-[7.5rem] px-2 text-center text-sm font-bold">{monthName(month, ar)}</span>
      <button
        type="button"
        disabled={last}
        className={cn('grid size-8 place-items-center rounded-lg disabled:opacity-40', dark ? 'hover:bg-white/15' : 'hover:bg-surface-sunken')}
        onClick={() => onChange(shiftMonth(month, 1))}
        aria-label="+1"
      >
        <ChevronLeft className="size-4 ltr:rotate-180" />
      </button>
    </div>
  );
}

export function Stat({ label, value, hint, warn, dark }: { label: string; value: string | number; hint?: string; warn?: boolean; dark?: boolean }) {
  return (
    <div
      className={cn(
        'rounded-xl px-3 py-2 ring-1',
        dark ? 'bg-white/10 ring-white/15' : 'bg-surface ring-border-subtle',
        warn && (dark ? 'bg-amber-400/25 ring-amber-200/40' : 'bg-warning-subtle ring-warning/30'),
      )}
    >
      <div className="text-2xl font-black tabular-nums leading-none">{value}</div>
      <div className={cn('mt-1 text-[11px]', dark ? 'text-white/75' : 'text-content-tertiary')}>{label}</div>
      {hint && <div className={cn('text-[10px]', dark ? 'text-white/60' : 'text-content-tertiary')}>{hint}</div>}
    </div>
  );
}

export function Panel({ title, hint, children, className }: { title: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('perf-rise rounded-2xl bg-surface p-4 ring-1 ring-border-subtle', className)}>
      <div className="mb-3">
        <h3 className="text-sm font-black">{title}</h3>
        {hint && <p className="text-[11px] text-content-tertiary">{hint}</p>}
      </div>
      {children}
    </section>
  );
}
