'use client';

import { useState } from 'react';
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, Paperclip } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { Button } from '@/ui/primitives';
import { Dialog } from '@/ui/overlay';
import { keyOf, type DayRange } from '@/ui/date-range-picker';
import { cn } from '@/ui/utils';

export type NoticesPeriod = 'day' | 'week';

/** A day's key as a date, in the browser's clock. */
function dateOf(key: string): Date {
  const [year, month, day] = key.split('-').map(Number) as [number, number, number];
  return new Date(year, month - 1, day);
}

function plus(key: string, days: number): string {
  const date = dateOf(key);
  date.setDate(date.getDate() + days);
  return keyOf(date);
}

/** The office's week: Saturday to Friday, the one holding the day given. */
export function weekOf(key: string): DayRange {
  const back = (dateOf(key).getDay() + 1) % 7; // Saturday 0 … Friday 6
  const from = plus(key, -back);
  return { from, to: plus(from, 6) };
}

/**
 * The file with notices, for one day or one week: the day or week chosen here,
 * the screen's other filters — teller, tab, status, currency, search — kept.
 */
export function NoticesExportDialog({
  open,
  onClose,
  onExport,
}: {
  open: boolean;
  onClose: () => void;
  onExport: (range: DayRange, period: NoticesPeriod) => void;
}) {
  const { t, locale } = useLocale();
  const [period, setPeriod] = useState<NoticesPeriod>('day');
  const [day, setDay] = useState(() => keyOf(new Date()));

  const range: DayRange = period === 'day' ? { from: day, to: day } : weekOf(day);
  const step = period === 'day' ? 1 : 7;
  const todayKey = keyOf(new Date());
  // Nothing after today: a file of days still to come is empty.
  const atEnd = (range.to ?? day) >= todayKey;

  const long = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const short = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  const choices: { key: NoticesPeriod; label: string; icon: typeof CalendarDays }[] = [
    { key: 'day', label: t('dealLog.daily'), icon: CalendarDays },
    { key: 'week', label: t('dealLog.weekly'), icon: CalendarRange },
  ];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('dealLog.pdfNotices')}
      description={t('dealLog.periodHint')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            icon={<Paperclip />}
            onClick={() => {
              onExport(range, period);
              onClose();
            }}
          >
            {t('dealLog.exportFile')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {choices.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={period === key}
              onClick={() => setPeriod(key)}
              className={cn(
                'flex h-14 items-center justify-center gap-2 rounded-2xl text-sm font-semibold ring-1 transition-colors',
                period === key
                  ? 'bg-primary text-white ring-primary shadow-[var(--shadow-sm)]'
                  : 'bg-surface-sunken text-content-secondary ring-border-subtle hover:text-content',
              )}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </div>

        <div className="rounded-2xl bg-surface-sunken p-3 ring-1 ring-border-subtle">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDay(plus(day, -step))}
              aria-label={period === 'day' ? t('dealLog.prevDay') : t('dealLog.prevWeek')}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-surface text-content-secondary ring-1 ring-border-subtle hover:text-content"
            >
              <ChevronRight className="size-4 ltr:rotate-180" />
            </button>
            <div className="min-w-0 flex-1 text-center">
              {period === 'day' ? (
                <p className="text-base font-bold text-content">{long.format(dateOf(day))}</p>
              ) : (
                <>
                  <p className="text-base font-bold text-content">
                    {short.format(dateOf(range.from!))} — {short.format(dateOf(range.to!))}
                  </p>
                  <p className="mt-0.5 text-xs text-content-tertiary">{t('dealLog.weekRule')}</p>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setDay(plus(day, step))}
              disabled={atEnd}
              aria-label={period === 'day' ? t('dealLog.nextDay') : t('dealLog.nextWeek')}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-surface text-content-secondary ring-1 ring-border-subtle hover:text-content disabled:opacity-40"
            >
              <ChevronLeft className="size-4 ltr:rotate-180" />
            </button>
          </div>

          <label className="mt-3 flex items-center justify-between gap-3">
            <span className="text-xs text-content-tertiary">{period === 'day' ? t('dealLog.pickDay') : t('dealLog.pickWeek')}</span>
            <input
              type="date"
              value={day}
              max={todayKey}
              onChange={(event) => event.target.value && setDay(event.target.value)}
              className="h-10 rounded-xl bg-surface px-3 text-sm text-content outline-none ring-1 ring-border-subtle focus:ring-primary"
            />
          </label>
        </div>

        <p className="text-xs text-content-tertiary">{t('dealLog.keepsFilters')}</p>
      </div>
    </Dialog>
  );
}
