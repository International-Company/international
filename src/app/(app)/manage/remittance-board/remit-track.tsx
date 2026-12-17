'use client';

import { searchable, shownPhone } from '@/lib/veiled-phone';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Activity,
  BadgeCheck,
  Building2,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileImage,
  Gauge,
  Hourglass,
  Inbox,
  ListChecks,
  ListTodo,
  MessageSquareReply,
  RefreshCw,
  Send,
  Timer,
  TrendingDown,
  UserCheck,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { Card, EmptyState, Skeleton } from '@/ui/primitives';
import { Money } from '@/ui/display';
import { DateRangePicker, keyOf as dayOf, type DayRange } from '@/ui/date-range-picker';
import { cn } from '@/ui/utils';
import { SearchTypeahead } from '@/ui/search-typeahead';
import { Marked } from '@/ui/marked';
import { typedDigits, wordsMatch } from '@/lib/arabic-search';
import { networkLabel } from '../inbox/notice-panel';

/**
 * The remittances desk's watch over every remittance, as the bank desk's over
 * every transfer: each followed from the customer's notice to the customer told,
 * one row each, with the time each step took and the one still waiting
 * counting up — orange after a quarter of an hour, red after half. The day's
 * figures across the top, the slowest step of the day named among them, and
 * what just happened down the side as it happens.
 */

type StageKey = 'received' | 'sent' | 'answered' | 'decided' | 'remitted' | 'paid' | 'told';
type State = 'new' | 'checking' | 'confirmed' | 'remitted' | 'done' | 'rejected' | 'stale' | 'dismissed';

interface Stage {
  at: string;
  by?: string | null;
  note?: string | null;
}

interface Line {
  id: string;
  source: 'bot' | 'teller';
  direction: 'IN' | 'OUT';
  network: string;
  country: string | null;
  customerName: string | null;
  customerPhone: string | null;
  amount: string | null;
  currency: string | null;
  agentName: string | null;
  owner: { nameAr: string; nameEn: string };
  state: State;
  late: 'ok' | 'late' | 'veryLate';
  waited: number | null;
  deal: { reference: string } | null;
  stages: Partial<Record<StageKey, Stage>>;
  createdAt: string;
}

const STAGES: StageKey[] = ['received', 'sent', 'answered', 'decided', 'remitted', 'paid', 'told'];

const STAGE_ICON: Record<StageKey, ReactNode> = {
  received: <FileImage className="size-3.5" />,
  sent: <Send className="size-3.5" />,
  answered: <MessageSquareReply className="size-3.5" />,
  decided: <BadgeCheck className="size-3.5" />,
  remitted: <ListTodo className="size-3.5" />,
  paid: <Building2 className="size-3.5" />,
  told: <UserCheck className="size-3.5" />,
};

const POLL_MS = 20_000;
type Show = 'all' | 'open' | 'late' | 'done';

const minutesBetween = (from: string, to: number) => Math.max(0, (to - new Date(from).getTime()) / 60_000);
const clockOf = (value: string) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
const finished = (line: Line) => line.state === 'done' || line.state === 'rejected';
const today = (): DayRange => {
  const key = dayOf(new Date());
  return { from: key, to: key };
};

/** Each step reached, with the minutes since the step reached before it. */
function gaps(line: Line): Partial<Record<StageKey, number>> {
  const out: Partial<Record<StageKey, number>> = {};
  let before: Stage | undefined;
  for (const stage of STAGES) {
    const reached = line.stages[stage];
    if (!reached) continue;
    if (before) out[stage] = minutesBetween(before.at, new Date(reached.at).getTime());
    before = reached;
  }
  return out;
}

export function RemitTrack({ onOpen }: { onOpen: (id: string) => void }) {
  const { t, locale } = useLocale();
  const [lines, setLines] = useState<Line[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [days, setDays] = useState<DayRange>(today);
  const [show, setShow] = useState<Show>('all');
  const [needle, setNeedle] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const edge = (key: string, end: boolean) => {
        const [year, month, day] = key.split('-').map(Number) as [number, number, number];
        return (end ? new Date(year, month - 1, day, 23, 59, 59, 999) : new Date(year, month - 1, day)).toISOString();
      };
      const params = new URLSearchParams({
        ...(days.from ? { from: edge(days.from, false) } : { from: new Date(2000, 0, 1).toISOString() }),
        ...(days.to ? { to: edge(days.to, true) } : {}),
      });
      const read = await api.get<{ lines: Line[] }>(`/api/inbox/board?${params.toString()}`);
      // What was put aside is not followed: it is not on its way anywhere.
      setLines(read.lines.filter((line) => line.state !== 'stale' && line.state !== 'dismissed'));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
      setNow(Date.now());
    }
  }, [days]);

  // Live: asked again every little while, and the clocks tick between.
  useEffect(() => {
    void load();
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [load]);

  /** A span of minutes as the counter says it: "7 د", "1 س 20 د", "2 ي 3 س". */
  const span = (minutes: number) => {
    const whole = Math.round(minutes);
    if (whole < 60) return `${whole} د`;
    if (whole < 24 * 60) return `${Math.floor(whole / 60)} س${whole % 60 ? ` ${whole % 60} د` : ''}`;
    return `${Math.floor(whole / 1440)} ي${Math.floor((whole % 1440) / 60) ? ` ${Math.floor((whole % 1440) / 60)} س` : ''}`;
  };
  const stageWord = (stage: StageKey) => t(`remitBoard.stage.${stage}`);

  /*
   * The slowest step of the days shown: of every step, the one remittances wait
   * at longest on average — where the work is held up, named.
   */
  const slowest = useMemo(() => {
    const spans = new Map<StageKey, number[]>();
    for (const line of lines ?? []) {
      for (const [stage, minutes] of Object.entries(gaps(line)) as [StageKey, number][]) {
        spans.set(stage, [...(spans.get(stage) ?? []), minutes]);
      }
    }
    const averages = [...spans.entries()]
      .filter(([, list]) => list.length >= 1)
      .map(([stage, list]) => ({ stage, minutes: list.reduce((sum, value) => sum + value, 0) / list.length, count: list.length }))
      .sort((a, b) => b.minutes - a.minutes);
    return averages[0] ?? null;
  }, [lines]);

  const summary = useMemo(() => {
    const all = lines ?? [];
    const spans = (from: StageKey, to: StageKey) => {
      const list = all.filter((line) => line.stages[from] && line.stages[to]).map((line) => minutesBetween(line.stages[from]!.at, new Date(line.stages[to]!.at).getTime()));
      return list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null;
    };
    return {
      total: all.length,
      waiting: all.filter((line) => line.state === 'new').length,
      checking: all.filter((line) => line.state === 'checking').length,
      late: all.filter((line) => line.late !== 'ok' && !finished(line)).length,
      veryLate: all.filter((line) => line.late === 'veryLate' && !finished(line)).length,
      done: all.filter((line) => line.state === 'done').length,
      avgAnswer: spans('sent', 'answered'),
      avgDone: spans('received', 'paid'),
    };
  }, [lines]);

  /** Any name or number on a remittance, however it is spelt. */
  const lineMatches = (line: Line, term: string) => {
    const digits = typedDigits(term);
    if (digits) {
      const amount = line.amount ? String(Number(line.amount) / 1e8) : '';
      return [searchable(line.customerPhone), line.deal?.reference, amount].some((value) => (value ?? '').replace(/\D/g, '').includes(digits));
    }
    return wordsMatch([line.customerName, line.agentName, line.country, line.deal?.reference, line.owner.nameAr].filter(Boolean).join(' '), term);
  };

  const rows = useMemo(() => {
    const folded = needle.trim();
    return (lines ?? [])
      .filter((line) => {
        if (show === 'open' && finished(line)) return false;
        if (show === 'done' && !finished(line)) return false;
        if (show === 'late' && (line.late === 'ok' || finished(line))) return false;
        return !folded || lineMatches(line, folded);
      })
      // Open first, the longest waiting at the top; then what was done, newest first.
      .sort((a, b) => {
        if (finished(a) !== finished(b)) return finished(a) ? 1 : -1;
        if (!finished(a)) return (b.waited ?? 0) - (a.waited ?? 0);
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, show, needle]);

  // What just happened: every step reached, newest first.
  const events = useMemo(
    () =>
      (lines ?? [])
        .flatMap((line) => STAGES.filter((stage) => line.stages[stage]).map((stage) => ({ line, stage, ...line.stages[stage]! })))
        .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
        .slice(0, 120),
    [lines],
  );

  return (
    <div className="space-y-3">
      {/* --- The day's figures, the slowest step among them --- */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-7">
        <Figure icon={<ListChecks />} label="كل الحوالات" value={lines ? summary.total : undefined} />
        <Figure icon={<Inbox />} label="للإرسال" value={lines ? summary.waiting : undefined} tone="primary" />
        <Figure icon={<Hourglass />} label="عند المندوب" value={lines ? summary.checking : undefined} tone="warning" />
        <Figure
          icon={<Timer />}
          label="متأخرة"
          value={lines ? summary.late : undefined}
          tone={summary.veryLate > 0 ? 'danger' : 'warning'}
          note={summary.veryLate > 0 ? `${summary.veryLate} أكثر من 30 د` : undefined}
          onClick={() => setShow('late')}
        />
        <Figure icon={<CheckCircle2 />} label="نُفّذت" value={lines ? summary.done : undefined} tone="success" />
        <Figure
          icon={<Gauge />}
          label="متوسط الإنجاز"
          value={summary.avgDone !== null ? span(summary.avgDone) : '—'}
          note={summary.avgAnswer !== null ? `ردّ المندوب: ${span(summary.avgAnswer)}` : undefined}
        />
        <Figure
          icon={<TrendingDown />}
          label="الخطوة الأبطأ"
          value={slowest ? stageWord(slowest.stage) : '—'}
          note={slowest ? `متوسطها ${span(slowest.minutes)} · ${slowest.count} حوالة` : undefined}
          tone={slowest && slowest.minutes >= 30 ? 'danger' : 'neutral'}
          smart
        />
      </div>

      <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_20rem]">
        {/* --- Every remittance, followed --- */}
        <Card className="flex min-h-[28rem] flex-col overflow-hidden p-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle p-2.5">
            <SearchTypeahead<Line>
              applied={needle}
              onApply={setNeedle}
              onOpen={(line) => onOpen(line.id)}
              placeholder="ابحث بالاسم أو الرقم أو رقم المعاملة"
              recentKey="ifms.remitTrack.recentSearches"
              keyOf={(line) => line.id}
              local={{ items: lines ?? [], match: lineMatches, label: t('typeahead.onScreen'), limit: 8 }}
              className="min-w-[12rem] flex-1"
              render={(line, term) => (
                <>
                  <span className="min-w-0 flex-1">
                    <Marked text={line.customerName ?? shownPhone(line.customerPhone) ?? '—'} query={term} className="block truncate text-sm font-bold" />
                    <span className="block truncate text-xs text-content-secondary">{networkLabel(t, line.network)}{line.country ? ` · ${line.country}` : ''}</span>
                  </span>
                  <span className="shrink-0 text-end text-xs">
                    <span className="block font-bold tabular-nums" dir="ltr">
                      {line.amount ? Number(line.amount) / 1e8 : ''} {line.currency ?? ''}
                    </span>
                    <span className={finished(line) ? 'text-success-text' : 'text-warning-text'}>{t(`remitBoard.state.${line.state}` as never)}</span>
                  </span>
                </>
              )}
            />
            <DateRangePicker value={days} onChange={setDays} className="h-9" />
            <div className="inline-flex rounded-full bg-surface-sunken p-0.5 ring-1 ring-border-subtle">
              {(
                [
                  ['all', 'الكل'],
                  ['open', 'قيد العمل'],
                  ['late', 'متأخرة'],
                  ['done', 'انتهت'],
                ] as const
              ).map(([option, label]) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setShow(option)}
                  className={cn(
                    'h-8 rounded-full px-3 text-xs font-semibold transition-colors',
                    show === option
                      ? option === 'late'
                        ? 'bg-warning text-white'
                        : 'bg-surface text-content shadow-[var(--shadow-sm)]'
                      : 'text-content-tertiary hover:text-content-secondary',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void load()}
              aria-label="تحديث مباشر"
              title="تحديث مباشر"
              className="inline-flex size-9 items-center justify-center rounded-full text-content-tertiary ring-1 ring-border-subtle hover:bg-surface-sunken hover:text-content"
            >
              <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
            </button>
          </div>

          {/* The steps' names, above the rows' tracks. */}
          <div className="hidden grid-cols-[15rem_minmax(0,1fr)_7.5rem] items-center gap-3 border-b border-border-subtle bg-surface-sunken/60 px-3 py-1.5 text-[11px] font-semibold text-content-tertiary md:grid">
            <span />
            <span className="grid grid-cols-7 text-center">
              {STAGES.map((stage) => (
                <span key={stage} className="px-0.5 text-[10px] leading-tight">
                  {stageWord(stage)}
                </span>
              ))}
            </span>
            <span />
          </div>

          <div className="min-h-0 flex-1 divide-y divide-border-subtle overflow-y-auto">
            {failed ? (
              <p className="p-6 text-center text-sm text-danger-text">{t('errors.generic')}</p>
            ) : !lines ? (
              <div className="space-y-2 p-3">
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
            ) : rows.length === 0 ? (
              <EmptyState icon={<Activity />} title={lines.length ? 'لا شيء يطابق البحث' : 'لا حوالات في هذه الأيام'} />
            ) : (
              rows.map((line) => {
                const late = finished(line) ? 'ok' : line.late;
                const stepGaps = gaps(line);
                // The step this remittance waited at longest: where it was held up.
                const worst = (Object.entries(stepGaps) as [StageKey, number][]).sort((a, b) => b[1] - a[1])[0];
                const took = line.stages.paid ? minutesBetween(line.stages.received?.at ?? line.createdAt, new Date(line.stages.paid.at).getTime()) : null;
                const waited = minutesBetween(line.createdAt, now);
                const expanded = open === line.id;
                const next = finished(line) ? undefined : STAGES.find((stage) => !line.stages[stage]);
                return (
                  <div
                    key={line.id}
                    id={`remit-track-${line.id}`}
                    className={cn(
                      'border-s-4 transition-colors',
                      late === 'veryLate'
                        ? 'border-s-danger bg-danger-subtle/30'
                        : late === 'late'
                          ? 'border-s-warning bg-warning-subtle/30'
                          : finished(line)
                            ? 'border-s-success/60'
                            : 'border-s-transparent',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setOpen(expanded ? null : line.id)}
                      className="grid w-full grid-cols-1 items-center gap-2 px-3 py-2.5 text-start hover:bg-surface-sunken/60 md:grid-cols-[15rem_minmax(0,1fr)_7.5rem] md:gap-3"
                    >
                      {/* The remittance. */}
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-[11px] font-bold text-primary-text">
                          {line.source === 'bot' ? '🤖' : line.direction === 'OUT' ? '↗' : '↙'}
                        </span>
                        <span className="min-w-0">
                          {line.amount ? (
                            <Money value={line.amount} currency={line.currency ?? ''} className="text-sm font-bold text-content" />
                          ) : (
                            <span className="text-sm font-bold text-content-tertiary">—</span>
                          )}
                          <span className="block truncate text-xs text-content-secondary">
                            {line.customerName ?? shownPhone(line.customerPhone) ?? '—'}
                            <span className="text-content-tertiary">
                              {' · '}
                              {networkLabel(t, line.network)}
                              {line.country && ` · ${line.country}`}
                            </span>
                          </span>
                        </span>
                      </span>

                      {/* Its way, step by step, the time between — the longest held in red. */}
                      <span className="grid grid-cols-7 items-start">
                        {STAGES.map((stage, index) => {
                          const reached = line.stages[stage];
                          const gap = stepGaps[stage];
                          const current = !reached && stage === next;
                          const held = worst && worst[0] === stage && worst[1] >= 15;
                          return (
                            <span key={stage} className="relative flex flex-col items-center text-center">
                              {index > 0 && (
                                <span
                                  aria-hidden
                                  className={cn('absolute end-1/2 top-3 h-0.5 w-full -translate-y-1/2', reached ? (held ? 'bg-danger' : 'bg-success') : 'bg-border-subtle')}
                                />
                              )}
                              <span
                                className={cn(
                                  'relative z-[1] flex size-6 items-center justify-center rounded-full ring-2 ring-surface',
                                  reached
                                    ? stage === 'decided' && line.state === 'rejected'
                                      ? 'bg-danger text-white'
                                      : 'bg-success text-white'
                                    : current
                                      ? late === 'veryLate'
                                        ? 'animate-pulse bg-danger text-white'
                                        : late === 'late'
                                          ? 'animate-pulse bg-warning text-white'
                                          : 'bg-primary-subtle text-primary-text ring-primary/30'
                                      : 'bg-surface-sunken text-content-tertiary',
                                )}
                                title={stageWord(stage)}
                              >
                                {STAGE_ICON[stage]}
                              </span>
                              <span className="ltr-content mt-1 text-[10px] tabular-nums text-content-tertiary">{reached ? clockOf(reached.at) : current ? '…' : '—'}</span>
                              {gap !== undefined && gap >= 1 && (
                                <span className={cn('text-[9px] font-semibold tabular-nums', held ? 'text-danger-text' : 'text-content-tertiary')}>+{span(gap)}</span>
                              )}
                              {stage === 'sent' && reached?.by && <span className="max-w-full truncate px-0.5 text-[9px] text-primary-text">{reached.by}</span>}
                            </span>
                          );
                        })}
                      </span>

                      {/* How long: waiting so far, or what it took. */}
                      <span className="flex items-center justify-between gap-2 md:justify-end">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums',
                            took !== null || finished(line)
                              ? 'bg-success-subtle text-success-text'
                              : late === 'veryLate'
                                ? 'bg-danger text-white'
                                : late === 'late'
                                  ? 'bg-warning text-white'
                                  : 'bg-surface-sunken text-content-secondary',
                          )}
                        >
                          {took !== null ? <CheckCircle2 className="size-3" /> : <Timer className="size-3" />}
                          {took !== null ? span(took) : span(line.waited ?? waited)}
                        </span>
                        <ChevronDown className={cn('size-4 text-content-tertiary transition-transform', expanded && 'rotate-180')} />
                      </span>
                    </button>

                    {/* Opened: each step in words — when, who, what was said. */}
                    {expanded && (
                      <div className="grid gap-3 bg-surface-sunken/50 px-4 pb-3 pt-1 md:grid-cols-[minmax(0,1fr)_auto]">
                        <ol className="space-y-2 border-s-2 border-border-subtle ps-4">
                          {STAGES.map((stage) => {
                            const reached = line.stages[stage];
                            return (
                              <li key={stage} className="relative">
                                <span
                                  className={cn(
                                    'absolute -start-[1.4rem] top-0.5 flex size-4 items-center justify-center rounded-full ring-2 ring-surface',
                                    reached ? 'bg-success text-white' : 'bg-surface text-content-tertiary ring-border-subtle',
                                  )}
                                />
                                <p className={cn('text-xs font-semibold', reached ? 'text-content' : 'text-content-tertiary')}>
                                  {stageWord(stage)}
                                  {reached && <span className="ms-2 font-normal tabular-nums text-content-tertiary">{clockOf(reached.at)}</span>}
                                  {worst && worst[0] === stage && worst[1] >= 15 && (
                                    <span className="ms-2 rounded-full bg-danger-subtle px-1.5 text-[10px] font-bold text-danger-text">الأبطأ: {span(worst[1])}</span>
                                  )}
                                </p>
                                {reached && (reached.by || reached.note) && (
                                  <p className="text-[11px] text-content-secondary">{[reached.by, reached.note].filter(Boolean).join(' · ')}</p>
                                )}
                              </li>
                            );
                          })}
                        </ol>
                        <div className="flex flex-col items-start gap-2 md:items-end">
                          {line.deal?.reference && <span className="ltr-content font-mono text-[11px] text-content-tertiary">{line.deal.reference}</span>}
                          <span className="text-[11px] text-content-tertiary">{locale === 'en' ? line.owner.nameEn : line.owner.nameAr}</span>
                          <button
                            type="button"
                            onClick={() => onOpen(line.id)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-semibold text-white hover:bg-primary-hover"
                          >
                            <ExternalLink className="size-3.5" />
                            فتح في المكتب
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </Card>

        {/* --- What just happened --- */}
        <Card className="flex max-h-[calc(100dvh-16rem)] min-h-[20rem] flex-col overflow-hidden p-0">
          <div className="flex items-center justify-between border-b border-border-subtle px-3 py-2.5">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-content">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-success" />
              </span>
              ما حدث للتو
            </h3>
            <span className="text-[10px] text-content-tertiary">مباشر</span>
          </div>
          <ol className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
            {!lines ? (
              <Skeleton className="h-40" />
            ) : events.length === 0 ? (
              <p className="p-4 text-center text-xs text-content-tertiary">لم يحدث شيء بعد في هذه الأيام</p>
            ) : (
              events.map((event, index) => (
                <li key={`${event.line.id}:${event.stage}:${index}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(event.line.id);
                      setShow('all');
                      setNeedle('');
                      document.getElementById(`remit-track-${event.line.id}`)?.scrollIntoView({ block: 'center' });
                    }}
                    className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-start hover:bg-surface-sunken"
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full',
                        event.stage === 'paid' || event.stage === 'told'
                          ? 'bg-success-subtle text-success-text'
                          : event.stage === 'sent' || event.stage === 'decided'
                            ? 'bg-primary-subtle text-primary-text'
                            : event.stage === 'answered'
                              ? 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300'
                              : 'bg-surface-sunken text-content-secondary',
                      )}
                    >
                      {STAGE_ICON[event.stage]}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-content">
                          {stageWord(event.stage)}
                          {event.line.amount && (
                            <>
                              {' · '}
                              <Money value={event.line.amount} currency={event.line.currency ?? ''} className="font-bold" />
                            </>
                          )}
                        </span>
                        <span className="shrink-0 text-[10px] tabular-nums text-content-tertiary">{clockOf(event.at)}</span>
                      </span>
                      <span className="block truncate text-[11px] text-content-secondary">
                        {[event.line.customerName, event.by, event.stage === 'answered' ? event.note : null].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </button>
                </li>
              ))
            )}
          </ol>
        </Card>
      </div>
    </div>
  );
}

/** One of the day's figures; the smart one marked as such. */
function Figure({
  icon,
  label,
  value,
  tone = 'neutral',
  note,
  onClick,
  smart = false,
}: {
  icon: ReactNode;
  label: string;
  value: number | string | undefined;
  tone?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger';
  note?: string;
  onClick?: () => void;
  smart?: boolean;
}) {
  const toneClass = {
    neutral: 'bg-surface-sunken text-content-secondary',
    primary: 'bg-primary-subtle text-primary-text',
    success: 'bg-success-subtle text-success-text',
    warning: 'bg-warning-subtle text-warning-text',
    danger: 'bg-danger-subtle text-danger-text',
  }[tone];
  const Body = onClick ? 'button' : 'div';
  return (
    <Body
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={cn(
        'relative flex items-center gap-3 rounded-2xl bg-surface p-3 text-start shadow-[var(--shadow-sm)] ring-1 ring-border-subtle',
        onClick && 'transition hover:ring-primary/30',
        smart && 'ring-violet-300/60 dark:ring-violet-500/30',
      )}
    >
      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl [&>svg]:size-5', toneClass)}>{icon}</span>
      <span className="min-w-0">
        <span className="flex items-center gap-1 truncate text-[11px] font-semibold text-content-tertiary">
          {label}
          {smart && <span className="rounded bg-violet-100 px-1 text-[9px] font-bold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">ذكي</span>}
        </span>
        <span className={cn('block truncate font-extrabold leading-tight tabular-nums text-content', typeof value === 'string' && value.length > 6 ? 'text-sm' : 'text-xl')}>{value === undefined ? '…' : value}</span>
        {note && <span className="block truncate text-[10px] text-content-tertiary">{note}</span>}
      </span>
    </Body>
  );
}
