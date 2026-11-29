'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { AlarmClock, BarChart3, CheckCircle2, Hourglass, Send, Timer, Trophy, Users } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { Money } from '@/ui/display';
import { Button, EmptyState, Skeleton } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';

interface Sum {
  currency: string;
  amount: string;
}

interface GroupRow {
  name: string;
  done: number;
  sums: Sum[];
  avgMinutes: number | null;
  late: number;
  waiting: number;
  waitingSums: Sum[];
}

interface Report {
  groups: GroupRow[];
  lateMinutes: number;
}

const PERIODS = [1, 7, 30] as const;

/** Minutes as people say them: 25 د, 1 س 10 د. */
function duration(minutes: number, min: string, hour: string): string {
  if (minutes < 60) return minutes + ' ' + min;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? hours + ' ' + hour + ' ' + rest + ' ' + min : hours + ' ' + hour;
}

/** A number counted up from nothing when it shows, as a board opening. */
function useCountUp(target: number, run: number): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (target <= 0) {
      setValue(0);
      return;
    }
    const started = performance.now();
    const span = 700;
    let frame = 0;
    const step = (now: number) => {
      const share = Math.min(1, (now - started) / span);
      setValue(Math.round(target * (1 - Math.pow(1 - share, 3))));
      if (share < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, run]);
  return value;
}

/** Each card rising in after the one before it. */
const rise = (index: number): CSSProperties => ({ animationDelay: `${80 + index * 70}ms` });

/**
 * How each group transfers are passed on to has done, in the bank desk: the
 * period's totals in a band across the top, then a card a group — how many it
 * sent and what they came to, how fast, how many late, what it holds now.
 */
export function PerformanceView({ canSend }: { canSend: boolean }) {
  const { t } = useLocale();
  const toast = useToast();
  const [days, setDays] = useState<(typeof PERIODS)[number]>(1);
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  /** Bumped on each load: the figures count up and the bars fill again. */
  const [run, setRun] = useState(0);
  const [filled, setFilled] = useState(false);

  useEffect(() => {
    let live = true;
    setReport(null);
    setFailed(false);
    setFilled(false);
    api
      .get<Report>(`/api/bank/performance?days=${days}`)
      .then((found) => {
        if (!live) return;
        setReport(found);
        setRun((value) => value + 1);
        // The bars grow once the cards are in.
        setTimeout(() => live && setFilled(true), 250);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [days]);

  const sendNow = () => {
    setSending(true);
    api
      .post<{ sent: boolean }>('/api/bank/performance', {})
      .then((done) => (done.sent ? toast.success(t('groupPerf.sent')) : toast.error(t('groupPerf.notSent'))))
      .catch(() => toast.error(t('groupPerf.notSent')))
      .finally(() => setSending(false));
  };

  const groups = report?.groups ?? [];
  const totalDone = groups.reduce((sum, group) => sum + group.done, 0);
  const totalLate = groups.reduce((sum, group) => sum + group.late, 0);
  const totalWaiting = groups.reduce((sum, group) => sum + group.waiting, 0);
  const most = Math.max(1, ...groups.map((group) => group.done));

  return (
    <div className="space-y-4">
      {/* --- The band: the period's totals --- */}
      <section className="perf-rise relative overflow-hidden rounded-2xl bg-gradient-to-l from-[#0b2a6f] via-[#1e40af] to-[#2563eb] p-4 text-white shadow-[var(--shadow-md)] sm:p-5">
        <div className="pointer-events-none absolute -top-16 start-1/3 size-48 rounded-full bg-white/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-white/15 ring-1 ring-white/20">
            <BarChart3 className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-black">{t('groupPerf.title')}</h2>
            <p className="text-xs text-white/75">{t('groupPerf.subtitle')}</p>
          </div>
          <div className="flex w-full rounded-xl bg-white/10 p-1 ring-1 ring-white/15 sm:inline-flex sm:w-auto" role="tablist">
            {PERIODS.map((period) => (
              <button
                key={period}
                type="button"
                role="tab"
                onClick={() => setDays(period)}
                aria-selected={days === period}
                className={cn(
                  'h-8 flex-1 rounded-lg px-3 text-sm font-semibold transition-all sm:flex-none',
                  days === period ? 'bg-white text-[#1e40af] shadow' : 'text-white/80 hover:text-white',
                )}
              >
                {t(`groupPerf.period.${period}` as never)}
              </button>
            ))}
          </div>
        </div>

        <div className="relative mt-4 grid grid-cols-3 gap-2 sm:gap-3">
          <BandFigure icon={CheckCircle2} label={t('groupPerf.done')} value={totalDone} run={run} />
          <BandFigure icon={AlarmClock} label={t('groupPerf.late')} value={totalLate} run={run} warn={totalLate > 0} />
          <BandFigure icon={Hourglass} label={t('groupPerf.waiting')} value={totalWaiting} run={run} />
        </div>

        <div className="relative mt-3 flex flex-wrap items-center gap-2 text-xs text-white/70">
          {report && <span>{t('groupPerf.lateRule').replace('{minutes}', String(report.lateMinutes))}</span>}
          {canSend && (
            <Button size="sm" variant="secondary" onClick={sendNow} loading={sending} className="ms-auto">
              <Send className="size-4" />
              {t('groupPerf.sendNow')}
            </Button>
          )}
        </div>
      </section>

      {/* --- A card a group --- */}
      {failed ? (
        <EmptyState title={t('errors.generic')} />
      ) : !report ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-52 rounded-2xl" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <EmptyState title={t('groupPerf.empty')} description={t('groupPerf.emptyHint')} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {groups.map((group, index) => {
            const counted = group.done + group.waiting;
            const lateShare = counted ? Math.round((group.late / counted) * 100) : 0;
            const top = index === 0 && group.done > 0;
            return (
              <article
                key={`${run}:${group.name}`}
                style={rise(index)}
                className={cn(
                  'perf-rise space-y-3 rounded-2xl bg-surface p-4 ring-1 transition-shadow hover:shadow-[var(--shadow-md)]',
                  top ? 'ring-primary/40' : 'ring-border-subtle',
                )}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      'grid size-9 shrink-0 place-items-center rounded-xl',
                      top ? 'bg-primary text-white' : 'bg-primary-subtle text-primary-text',
                    )}
                  >
                    {top ? <Trophy className="size-4" /> : <Users className="size-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold" title={group.name}>
                      {group.name}
                    </div>
                    {top && <div className="text-xs font-semibold text-primary-text">{t('groupPerf.busiest')}</div>}
                  </div>
                  <div className="text-end">
                    <CountUp value={group.done} run={run} className="text-2xl font-black tabular-nums" />
                    <div className="text-[11px] text-content-tertiary">{t('groupPerf.doneShort')}</div>
                  </div>
                </div>

                <div className="h-1.5 overflow-hidden rounded-full bg-surface-sunken">
                  <div
                    className="h-full rounded-full bg-gradient-to-l from-[#1e40af] to-[#3b82f6] transition-[width] duration-700 ease-out"
                    style={{ width: filled ? `${(group.done / most) * 100}%` : '0%' }}
                  />
                </div>

                <div className="flex min-h-5 flex-wrap gap-x-3 gap-y-1 text-sm font-semibold">
                  {group.sums.map((sum) => (
                    <Money key={sum.currency} value={sum.amount} currency={sum.currency} />
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <Figure
                    icon={Timer}
                    label={t('groupPerf.avg')}
                    value={group.avgMinutes === null ? '—' : duration(group.avgMinutes, t('groupPerf.min'), t('groupPerf.hour'))}
                  />
                  <Figure
                    icon={AlarmClock}
                    label={t('groupPerf.lateShare')}
                    value={counted ? `${lateShare}%` : '—'}
                    tone={lateShare >= 30 ? 'text-danger-text' : lateShare > 0 ? 'text-warning-text' : undefined}
                    hint={group.late ? `${group.late}` : undefined}
                  />
                  <Figure
                    icon={Hourglass}
                    label={t('groupPerf.waiting')}
                    value={String(group.waiting)}
                    tone={group.waiting ? 'text-warning-text' : undefined}
                  />
                </div>

                {group.waitingSums.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-warning-subtle px-3 py-2 text-xs text-warning-text">
                    <span className="font-semibold">{t('groupPerf.holding')}</span>
                    {group.waitingSums.map((sum) => (
                      <Money key={sum.currency} value={sum.amount} currency={sum.currency} />
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CountUp({ value, run, className }: { value: number; run: number; className?: string }) {
  const shown = useCountUp(value, run);
  return <div className={className}>{shown}</div>;
}

function BandFigure({
  icon: Icon,
  label,
  value,
  run,
  warn,
}: {
  icon: typeof Users;
  label: string;
  value: number;
  run: number;
  warn?: boolean;
}) {
  return (
    <div className={cn('flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2.5 ring-1 ring-white/15 sm:gap-3', warn && 'bg-red-500/25 ring-red-300/40')}>
      <Icon className="hidden size-6 shrink-0 text-white/85 sm:block" />
      <div>
        <CountUp value={value} run={run} className="text-2xl font-black tabular-nums leading-none" />
        <div className="mt-1 text-[11px] text-white/75">{label}</div>
      </div>
    </div>
  );
}

function Figure({
  icon: Icon,
  label,
  value,
  tone,
  hint,
}: {
  icon: typeof Users;
  label: string;
  value: string;
  tone?: string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl bg-surface-sunken px-2 py-2">
      <Icon className={cn('mx-auto size-4 text-content-tertiary', tone)} />
      <div className={cn('mt-1 text-sm font-bold tabular-nums', tone)}>
        {value}
        {hint && <span className="ms-1 text-[11px] font-normal opacity-70">({hint})</span>}
      </div>
      <div className="text-[11px] text-content-tertiary">{label}</div>
    </div>
  );
}
