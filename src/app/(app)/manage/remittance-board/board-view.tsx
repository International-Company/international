'use client';

import { searchable, shownPhone } from '@/lib/veiled-phone';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Archive,
  BadgeCheck,
  Bot,
  Inbox,
  Settings2,
  Undo2,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileImage,
  Hourglass,
  ListChecks,
  MessageSquareReply,
  RefreshCw,
  Search,
  Send,
  Timer,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { useToast } from '@/ui/overlay';
import { Card, EmptyState, Skeleton } from '@/ui/primitives';
import { Input } from '@/ui/form';
import { DateText, Money } from '@/ui/display';
import { DateRangePicker, keyOf as dayOf, type DayRange } from '@/ui/date-range-picker';
import { cn } from '@/ui/utils';
import { SearchTypeahead } from '@/ui/search-typeahead';
import { Marked } from '@/ui/marked';
import { typedDigits, wordsMatch } from '@/lib/arabic-search';
import { networkLabel } from '../inbox/notice-panel';
import { PartsBar } from '../../bank/parts';
import { readingTag, type Verdict } from '@/modules/whatsapp/agent-reading';

type Stage = 'received' | 'sent' | 'answered' | 'decided' | 'remitted' | 'paid' | 'told';
type State = 'new' | 'checking' | 'confirmed' | 'remitted' | 'done' | 'rejected' | 'stale' | 'dismissed';

interface Line {
  id: string;
  chatId: string;
  imageId: string | null;
  direction: 'IN' | 'OUT';
  beneficiaryName: string | null;
  deliverAmount: string | null;
  deliverCurrency: string | null;
  owner: { id: string; nameAr: string; nameEn: string };
  mine: boolean;
  /** Taken in by the private number's bot, or from a teller's conversation. */
  source: 'bot' | 'teller';
  /** Other notices of the last month with this remittance's number. */
  duplicates: number;
  /** The agent's latest answer as the AI read it. */
  reading: { verdict: Verdict; amount: string | null; currency: string | null; ask: string | null; summary: string | null } | null;
  country: string | null;
  customerName: string | null;
  customerPhone: string | null;
  network: string;
  amount: string | null;
  currency: string | null;
  agentName: string | null;
  note: string | null;
  agentSaid: 'yes' | 'no' | 'unclear' | null;
  auto: boolean;
  state: State;
  waited: number | null;
  late: 'ok' | 'late' | 'veryLate';
  deal: {
    id: string;
    reference: string;
    fromAmount: string;
    fromCurrency: string;
    toAmount: string;
    toCurrency: string;
    bank: boolean;
    /** Its transfer paid in part: what was sent, and what is left. */
    parts?: { total: string; paid: string; remaining: string; currency: string; closed?: boolean } | null;
    channel: string | null;
    account: string | null;
  } | null;
  stages: Partial<Record<Stage, { at: string; by?: string | null; note?: string | null }>>;
  createdAt: string;
}

interface Board {
  lines: Line[];
  summary: {
    total: number;
    incoming: number;
    outgoing: number;
    new: number;
    checking: number;
    confirmed: number;
    remitted: number;
    done: number;
    rejected: number;
    stale: number;
    dismissed: number;
    fromBot: number;
    duplicates?: number;
    late: number;
    avgAnswer: number | null;
    avgDone: number | null;
  };
  owners: { id: string; nameAr: string; nameEn: string }[];
  stamp?: string;
}

const STAGES: Stage[] = ['received', 'sent', 'answered', 'decided', 'remitted', 'paid', 'told'];

const STATE_STYLE: Record<State, string> = {
  new: 'bg-surface-sunken text-content-secondary',
  checking: 'bg-warning-subtle text-warning-text',
  confirmed: 'bg-primary-subtle text-primary-text',
  remitted: 'bg-[#e0e7ff] text-[#3730a3] dark:bg-[#312e81]/50 dark:text-[#c7d2fe]',
  done: 'bg-success-subtle text-success-text',
  rejected: 'bg-danger-subtle text-danger-text',
  stale: 'bg-surface-sunken text-content-tertiary',
  dismissed: 'bg-surface-sunken text-content-tertiary line-through',
};

/** The queues, in the order the work goes: as the bank desk lists what waits. */
const QUEUES: State[] = ['new', 'checking', 'confirmed', 'remitted'];
const closed = (state: State) => state === 'done' || state === 'rejected' || state === 'stale' || state === 'dismissed';

const STAGE_ICON: Record<Stage, ReactNode> = {
  received: <FileImage className="size-3.5" />,
  sent: <Send className="size-3.5" />,
  answered: <MessageSquareReply className="size-3.5" />,
  decided: <BadgeCheck className="size-3.5" />,
  remitted: <ListChecks className="size-3.5" />,
  paid: <Building2 className="size-3.5" />,
  told: <UserCheck className="size-3.5" />,
};

const today = (): DayRange => {
  const key = dayOf(new Date());
  return { from: key, to: key };
};

const clock = (value: string) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));

/** Minutes as the desk says them: 12 د, 2 س 5 د, 3 ي. */
function waitedText(minutes: number, t: ReturnType<typeof useLocale>['t']): string {
  if (minutes < 60) return t('remitBoard.min', { n: minutes });
  if (minutes < 24 * 60) return t('remitBoard.hours', { h: Math.floor(minutes / 60), m: minutes % 60 });
  return t('remitBoard.days', { d: Math.floor(minutes / (24 * 60)) });
}

/**
 * The remittances taken from WhatsApp, as the bank desk shows transfers: the
 * figures across the top, a row each with its track from notice to money
 * paid, the step it waits on coloured by how long, and the whole of it beside.
 */
export function BoardView({ everyone, focus = null }: { everyone: boolean; /** A remittance to open, asked for from another tab. */ focus?: string | null }) {
  const { t, locale } = useLocale();
  const toast = useToast();
  const [board, setBoard] = useState<Board | null>(null);
  const [days, setDays] = useState<DayRange>(today);
  const [owner, setOwner] = useState('');
  const [show, setShow] = useState<'all' | State | 'late'>('all');
  const [way, setWay] = useState<'all' | 'IN' | 'OUT'>('all');
  /** One method — Western Union, MoneyGram… — and one agent's group, as the bank desk picks a bank and a group. */
  const [network, setNetwork] = useState<string | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  // Opened from the track or another tab: the remittance shown at once.
  useEffect(() => {
    if (focus) setOpen(focus);
  }, [focus]);
  const [loading, setLoading] = useState(false);

  /** What was last read: the next look asks only whether it changed. */
  const stamp = useRef<string | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) {
      setLoading(true);
      stamp.current = null;
    }
    try {
      const edge = (key: string, end: boolean) => {
        const [year, month, day] = key.split('-').map(Number) as [number, number, number];
        return (end ? new Date(year, month - 1, day, 23, 59, 59, 999) : new Date(year, month - 1, day)).toISOString();
      };
      const params = new URLSearchParams({
        ...(days.from ? { from: edge(days.from, false) } : { from: new Date(2000, 0, 1).toISOString() }),
        ...(days.to ? { to: edge(days.to, true) } : {}),
        ...(owner ? { owner } : {}),
        ...(quiet && stamp.current ? { stamp: stamp.current } : {}),
      });
      const read = await api.get<Board | { same: true; stamp: string }>(`/api/inbox/board?${params.toString()}`);
      if ('same' in read) return;
      stamp.current = read.stamp ?? null;
      setBoard(read);
    } catch (cause) {
      // A look in the background that failed says nothing: the next one tries again.
      if (quiet) return;
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
      setBoard((current) => current ?? null);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, owner]);

  useEffect(() => {
    void load();
    // Every few seconds, a light look: the board is read again only when something on it changed.
    const timer = setInterval(() => {
      if (!document.hidden) void load(true);
    }, 5_000);
    // Back to the page: looked at at once.
    const shown = () => !document.hidden && void load(true);
    document.addEventListener('visibilitychange', shown);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [load]);

  const words = query.trim();
  /** Any name or number on a remittance, however it is spelt. */
  const lineMatches = (line: Line, term: string) => {
    const digits = typedDigits(term);
    if (digits) return [searchable(line.customerPhone), line.deal?.account, line.deal?.reference].some((value) => (value ?? '').replace(/\D/g, '').includes(digits));
    return wordsMatch([line.customerName, line.beneficiaryName, line.deal?.reference, line.agentName, line.owner.nameAr].filter(Boolean).join(' '), term);
  };
  /** Through the way, the method and the group chosen: what the figures and the list both count. */
  const picked = (line: Line) => (way === 'all' || line.direction === way) && (!network || line.network === network) && (!group || (line.agentName ?? '') === group);
  const rows = useMemo(
    () =>
      (board?.lines ?? [])
        .filter(picked)
        .filter((line) =>
          show === 'all'
            ? line.state !== 'stale' && line.state !== 'dismissed'
            : show === 'late'
              ? line.late !== 'ok' && !closed(line.state)
              : show === 'stale'
                ? line.state === 'stale' || line.state === 'dismissed'
                : line.state === show,
        )
        .filter((line) => !words || lineMatches(line, words))
        // What still waits first, the longest waiting on top; then the finished, newest first.
        .sort((a, b) => {
          const openA = !closed(a.state);
          const openB = !closed(b.state);
          if (openA !== openB) return openA ? -1 : 1;
          // Queue by queue in the order the work goes, then the longest waiting on top.
          if (openA && a.state !== b.state) return QUEUES.indexOf(a.state) - QUEUES.indexOf(b.state);
          return openA ? (b.waited ?? 0) - (a.waited ?? 0) : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [board, show, way, network, group, words],
  );
  /** The queue a row is under, by name; the finished share one. */
  const headerOf = (line: Line) => (closed(line.state) ? 'انتهت' : t(`remitBoard.show.${line.state}` as never));
  const opened = board?.lines.find((line) => line.id === open) ?? null;
  /** The customer told with the receipt, by hand, for a remittance sent before it was done by itself. */
  const [telling, setTelling] = useState(false);
  const tell = async (id: string) => {
    setTelling(true);
    try {
      await api.post('/api/inbox/board', { action: 'tell', id });
      toast.success(t('remitBoard.told'));
      void load();
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setTelling(false);
    }
  };
  /** Done to the one open: sent, decided, put aside — then the board read again. */
  const [acting, setActing] = useState(false);
  const [sendTo, setSendTo] = useState('');
  const [groups, setGroups] = useState<{ chat: string; name: string; countries: string[] }[] | null>(null);
  const loadGroups = () => {
    if (groups !== null) return;
    setGroups([]);
    api
      .post<{ chat: string; name: string; countries: string[] }[]>('/api/inbox/board', { action: 'groups' })
      .then(setGroups)
      .catch(() => setGroups(null));
  };
  const act = async (body: Record<string, unknown>, done: string) => {
    setActing(true);
    try {
      await api.post('/api/inbox/board', body);
      toast.success(done);
      setSendTo('');
      void load();
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setActing(false);
    }
  };
  // Each step in the words of its way: sent out, the agent carries it out rather than checks it.
  const stageWord = (line: Line, stage: Stage | 'rejected') =>
    line.direction === 'OUT' ? t(`remitBoard.stageOut.${stage}`) : t(`remitBoard.stage.${stage}`);
  const summary = board?.summary;

  /** A set of remittances in figures: how many, how many late, and what they come to in the money most are in. */
  const figure = (list: Line[]) => {
    const sums = new Map<string, bigint>();
    for (const line of list) {
      if (line.amount && line.currency) sums.set(line.currency, (sums.get(line.currency) ?? 0n) + BigInt(line.amount));
    }
    const top = [...sums.entries()].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))[0];
    return {
      count: list.length,
      late: list.filter((line) => line.late !== 'ok' && !closed(line.state)).length,
      sum: top ? { amount: top[1].toString(), currency: top[0] } : null,
      more: Math.max(0, sums.size - 1),
    };
  };
  const counted = (board?.lines ?? []).filter(picked);
  const of = (...states: State[]) => figure(counted.filter((line) => states.includes(line.state)));
  const whole = figure(counted.filter((line) => line.state !== 'stale' && line.state !== 'dismissed'));
  const tiles: { key: 'all' | State; label: string; bar: string; fig: ReturnType<typeof figure>; badge?: string; tone?: string }[] = [
    { key: 'all', label: t('remitBoard.show.all'), bar: 'bg-primary', fig: whole },
    { key: 'new', label: t('remitBoard.show.new'), bar: 'bg-primary', fig: of('new'), badge: summary?.fromBot ? `🤖 ${summary.fromBot}` : undefined },
    { key: 'checking', label: t('remitBoard.show.checking'), bar: 'bg-warning', fig: of('checking') },
    { key: 'confirmed', label: t('remitBoard.show.confirmed'), bar: 'bg-primary', fig: of('confirmed') },
    { key: 'remitted', label: t('remitBoard.show.remitted'), bar: 'bg-warning', fig: of('remitted') },
    { key: 'done', label: t('remitBoard.show.done'), bar: 'bg-success', fig: of('done') },
    { key: 'rejected', label: t('remitBoard.show.rejected'), bar: 'bg-danger', fig: of('rejected'), tone: of('rejected').count ? 'text-danger-text' : undefined },
    { key: 'stale', label: t('remitBoard.show.stale'), bar: 'bg-content-tertiary', fig: of('stale', 'dismissed') },
  ];
  return (
    <div className="space-y-4">
      {/* The figures across the top: each a filter. */}
      {/* --- The figures, each a filter: as the bank desk's --- */}
      <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-4 sm:overflow-visible sm:px-0 sm:pb-0">
        {tiles.map((tile) => {
          const chosen = show === tile.key;
          const share = tile.key === 'all' ? (whole.count ? 100 : 0) : Math.min(100, Math.round((tile.fig.count / Math.max(whole.count, 1)) * 100));
          return (
            <button
              key={tile.key}
              type="button"
              onClick={() => setShow(chosen && tile.key !== 'all' ? 'all' : tile.key)}
              aria-pressed={chosen}
              className={cn(
                'group relative flex min-w-[9.5rem] shrink-0 snap-start flex-col rounded-2xl bg-surface p-3.5 text-start ring-1 transition-all duration-200 sm:min-w-0 sm:p-4',
                chosen
                  ? 'shadow-[0_8px_24px_-12px_rgb(37_99_235/0.45)] ring-2 ring-primary'
                  : 'shadow-[0_1px_2px_rgb(15_23_42/0.05)] ring-border-subtle hover:-translate-y-0.5 hover:shadow-[0_10px_24px_-14px_rgb(15_23_42/0.3)]',
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className={cn('truncate text-[12px] font-medium', chosen ? 'text-primary-text' : 'text-content-secondary')}>{tile.label}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {tile.badge && (
                    <span className="rounded-full bg-primary-subtle px-2 py-0.5 text-[10px] font-semibold tabular-nums text-primary-text">{tile.badge}</span>
                  )}
                  {tile.fig.late > 0 && (
                    <span className="rounded-full bg-danger-subtle px-2 py-0.5 text-[10px] font-semibold tabular-nums text-danger-text">
                      {tile.fig.late} متأخرة
                    </span>
                  )}
                </span>
              </span>
              <span className={cn('mt-2.5 text-[26px] font-semibold leading-none tabular-nums tracking-tight sm:text-[30px]', tile.tone ?? 'text-content')}>
                {board ? tile.fig.count : '…'}
              </span>
              <span className="ltr-content mt-2 flex min-h-[16px] flex-wrap items-center justify-end gap-x-1 text-[12px] text-content-tertiary">
                {tile.fig.sum && <Money value={tile.fig.sum.amount} currency={tile.fig.sum.currency} />}
                {tile.fig.more > 0 && <span>+{tile.fig.more}</span>}
              </span>
              <span className="mt-3 block h-1 overflow-hidden rounded-full bg-surface-sunken" aria-hidden>
                <span className={cn('block h-full rounded-full transition-all duration-500', tile.bar)} style={{ width: `${share}%` }} />
              </span>
            </button>
          );
        })}
      </div>

      <Card className="overflow-hidden p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle p-3">
          <div className="min-w-[12rem] flex-1">
            <SearchTypeahead<Line>
              applied={query}
              onApply={setQuery}
              onOpen={(line) => setOpen(line.id)}
              placeholder={t('remitBoard.search')}
              recentKey="ifms.remitBoard.recentSearches"
              keyOf={(line) => line.id}
              local={{ items: board?.lines ?? [], match: lineMatches, label: t('typeahead.onScreen'), limit: 8 }}
              render={(line, term) => (
                <>
                  <span className="min-w-0 flex-1">
                    <Marked
                      text={line.customerName ?? shownPhone(line.customerPhone) ?? '—'}
                      query={term}
                      className="block truncate text-sm font-bold"
                    />
                    <span className="block truncate text-xs text-content-secondary">
                      {line.beneficiaryName && <Marked text={line.beneficiaryName} query={term} />}
                      {line.deal?.reference && <span className="ms-1.5 font-mono text-content-tertiary">{line.deal.reference}</span>}
                    </span>
                  </span>
                  <span className="shrink-0 text-end text-xs">
                    <span className="block font-bold">{line.direction === 'IN' ? '↙' : '↗'} {line.amount ? Number(line.amount) / 1e8 : ''} {line.currency ?? ''}</span>
                    <span className="text-content-tertiary">{t(`remitBoard.state.${line.state}` as never)}</span>
                  </span>
                </>
              )}
            />
          </div>
          <div className="flex h-10 items-center gap-1 rounded-xl bg-surface-sunken p-1 ring-1 ring-border-subtle">
            {(['all', 'IN', 'OUT'] as const).map((entry) => (
              <button
                key={entry}
                type="button"
                aria-pressed={way === entry}
                onClick={() => setWay(entry)}
                className={cn(
                  'h-8 rounded-lg px-3 text-xs font-bold transition-colors',
                  way === entry ? 'bg-surface text-content shadow-sm' : 'text-content-tertiary hover:text-content-secondary',
                )}
              >
                {t(`remitBoard.way.${entry}`)}
                {entry !== 'all' && summary && (
                  <span className="ms-1 tabular-nums text-content-tertiary">
                    {entry === 'IN' ? summary.incoming : summary.outgoing}
                  </span>
                )}
              </button>
            ))}
          </div>
          <DateRangePicker value={days} onChange={setDays} className="h-10" />
          {/* The method and the agent's group, each with how many: as the bank desk's banks and groups. */}
          <select
            value={network ?? ''}
            onChange={(event) => setNetwork(event.target.value || null)}
            className="h-10 rounded-xl bg-surface-sunken px-3 text-sm font-semibold text-content outline-none ring-1 ring-border-subtle"
            aria-label="الشبكة"
          >
            <option value="">كل الشبكات</option>
            {[...new Map((board?.lines ?? []).map((line) => [line.network, (board?.lines ?? []).filter((other) => other.network === line.network).length])).entries()].map(([name, count]) => (
              <option key={name} value={name}>
                {networkLabel(t, name)} ({count})
              </option>
            ))}
          </select>
          <select
            value={group ?? ''}
            onChange={(event) => setGroup(event.target.value || null)}
            className="h-10 max-w-[14rem] rounded-xl bg-surface-sunken px-3 text-sm font-semibold text-content outline-none ring-1 ring-border-subtle"
            aria-label="المجموعة"
          >
            <option value="">كل المجموعات</option>
            {[...new Map((board?.lines ?? []).filter((line) => line.agentName).map((line) => [line.agentName!, (board?.lines ?? []).filter((other) => other.agentName === line.agentName).length])).entries()].map(([name, count]) => (
              <option key={name} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>
          {everyone && (
            <select
              value={owner}
              onChange={(event) => setOwner(event.target.value)}
              className="h-10 rounded-xl bg-surface-sunken px-3 text-sm font-semibold text-content ring-1 ring-border-subtle"
            >
              <option value="">{t('remitBoard.allTellers')}</option>
              {(board?.owners ?? []).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {locale === 'ar' ? entry.nameAr : entry.nameEn}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => void load()}
            aria-label={t('common.refresh')}
            className="inline-flex size-10 items-center justify-center rounded-xl text-content-tertiary ring-1 ring-border-subtle hover:bg-surface-sunken"
          >
            <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
          </button>
          {summary && (summary.avgAnswer !== null || summary.avgDone !== null) && (
            <p className="flex w-full flex-wrap gap-x-4 gap-y-1 text-[11px] font-semibold text-content-tertiary">
              {summary.avgAnswer !== null && (
                <span className="inline-flex items-center gap-1">
                  <Timer className="size-3" />
                  {t('remitBoard.avgAnswer', { n: summary.avgAnswer })}
                </span>
              )}
              {summary.avgDone !== null && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="size-3" />
                  {t('remitBoard.avgDone', { n: summary.avgDone })}
                </span>
              )}
              {(summary.duplicates ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-danger-subtle px-2 py-0.5 text-danger-text">
                  <AlertTriangle className="size-3" />
                  {summary.duplicates} برقم حوالة مكرر
                </span>
              )}
              {(days.from !== today().from || days.to !== today().to || network || group || way !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setDays(today());
                    setNetwork(null);
                    setGroup(null);
                    setWay('all');
                    setShow('all');
                  }}
                  className="ms-auto inline-flex items-center gap-1 text-content-tertiary hover:text-danger-text"
                >
                  <X className="size-3" />
                  رجوع لليوم
                </button>
              )}
            </p>
          )}
        </div>

        {!board ? (
          <div className="space-y-2 p-3">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-8">
            <EmptyState title={t('remitBoard.empty')} description={t('remitBoard.emptyHint')} />
          </div>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {rows.map((line, index) => (
              <li key={line.id}>
                {/* A queue begins: its name, how many, and what they come to — as the bank desk heads its own. */}
                {show === 'all' && headerOf(line) !== (index > 0 ? headerOf(rows[index - 1]!) : null) && (
                  <div className="flex items-center justify-between bg-surface-sunken/70 px-3 py-1.5 text-xs font-bold text-content-secondary">
                    <span>{headerOf(line)}</span>
                    <span className="tabular-nums text-content-tertiary">{rows.filter((other) => headerOf(other) === headerOf(line)).length}</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(line.id)}
                  className={cn(
                    'grid w-full items-center gap-x-3 gap-y-2 border-s-4 px-3 py-2.5 text-start transition-colors hover:bg-surface-sunken/60 md:grid-cols-[4.5rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.6fr)_7rem]',
                    line.state === 'done' || line.state === 'rejected'
                      ? 'border-s-transparent'
                      : line.late === 'veryLate'
                        ? 'border-s-danger'
                        : line.late === 'late'
                          ? 'border-s-warning'
                          : 'border-s-transparent',
                    open === line.id && 'bg-primary-subtle/40',
                  )}
                >
                  <span className="hidden text-sm font-semibold tabular-nums text-content md:block">{clock(line.createdAt)}</span>
                  <span className="flex min-w-0 items-center gap-2.5">
                    {line.imageId ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/inbox/images/${line.imageId}`}
                        alt=""
                        loading="lazy"
                        className="size-10 shrink-0 rounded-lg bg-surface-sunken object-cover ring-1 ring-border-subtle"
                      />
                    ) : (
                      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-base ring-1 ring-border-subtle">
                        {line.direction === 'OUT' ? '📤' : '📥'}
                      </span>
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold text-content">
                        {line.customerName ?? shownPhone(line.customerPhone) ?? '—'}
                      </span>
                      <span className="block truncate text-[11px] text-content-tertiary">
                        <span
                          className={cn(
                            'me-1 rounded px-1 text-[10px] font-bold',
                            line.direction === 'OUT' ? 'bg-primary-subtle text-primary-text' : 'bg-success-subtle text-success-text',
                          )}
                        >
                          {t(line.direction === 'OUT' ? 'inbox.out.short' : 'inbox.out.inShort')}
                        </span>
                        {line.source === 'bot' && (
                          <span className="me-1 inline-flex items-center gap-0.5 rounded bg-primary-subtle px-1 text-[10px] font-bold text-primary-text">
                            <Bot className="size-3" />
                            البوت
                          </span>
                        )}
                        {networkLabel(t, line.network)}
                        {line.country && ` · ${line.country}`}
                        {line.direction === 'OUT' && line.beneficiaryName && ` → ${line.beneficiaryName}`}
                        {everyone && ` · ${locale === 'ar' ? line.owner.nameAr : line.owner.nameEn}`}
                        <span className="md:hidden"> · {clock(line.createdAt)}</span>
                      </span>
                    </span>
                  </span>
                  <span className="min-w-0 text-sm">
                    {line.deal ? (
                      <span className="ltr-content flex flex-wrap items-baseline gap-x-1 font-semibold tabular-nums text-content">
                        <Money value={line.deal.fromAmount} currency={line.deal.fromCurrency} />
                        <span className="text-content-tertiary">→</span>
                        {/* Sent out: what reaches the beneficiary, not what the agent is owed. */}
                        {line.direction === 'OUT' && line.deliverAmount ? (
                          <Money value={line.deliverAmount} currency={line.deliverCurrency ?? ''} />
                        ) : (
                          <Money value={line.deal.toAmount} currency={line.deal.toCurrency} />
                        )}
                      </span>
                    ) : line.direction === 'OUT' && line.deliverAmount ? (
                      <span className="ltr-content font-semibold tabular-nums text-content">
                        <Money value={line.deliverAmount} currency={line.deliverCurrency ?? ''} />
                      </span>
                    ) : line.amount ? (
                      <span className="ltr-content font-semibold tabular-nums text-content">
                        <Money value={line.amount} currency={line.currency ?? ''} />
                      </span>
                    ) : (
                      <span className="text-xs text-content-tertiary">—</span>
                    )}
                    {line.deal && (
                      <span className="ltr-content block truncate font-mono text-[10px] text-content-tertiary">{line.deal.reference}</span>
                    )}
                    {line.deal?.parts && (
                      <PartsBar
                        amount={line.deal.parts.total}
                        paid={line.deal.parts.paid}
                        currency={line.deal.parts.currency}
                        closed={line.deal.parts.closed}
                        className="mt-1 max-w-[10rem]"
                      />
                    )}
                  {/* What the agent said, as the AI read it: before anyone decides. */}
                  {line.reading && !closed(line.state) && line.reading.verdict !== 'OTHER' && (() => {
                    const tag = readingTag({ ...line.reading, amount: line.reading.amount ? BigInt(line.reading.amount) : null });
                    return (
                      <span
                        title={line.reading.summary ?? undefined}
                        className={cn(
                          'mt-1 block max-w-full truncate rounded-full px-1.5 py-0.5 text-[10px] font-bold w-fit',
                          tag.tone === 'success' ? 'bg-success-subtle text-success-text' : tag.tone === 'danger' ? 'bg-danger-subtle text-danger-text' : 'bg-warning-subtle text-warning-text',
                        )}
                      >
                        {tag.text}
                      </span>
                    );
                  })()}
                  </span>
                  {/* The track: each step lit once it is done, the one it waits on pulsing. */}
                  <span className="flex items-center" aria-label={t(`remitBoard.state.${line.state}`)}>
                    {STAGES.map((stage, index) => {
                      const done = Boolean(line.stages[stage]);
                      const next = !done && (index === 0 || Boolean(line.stages[STAGES[index - 1]!]));
                      const stopped = line.state === 'rejected' && !done;
                      return (
                        <span key={stage} className="flex flex-1 items-center last:flex-none">
                          <span
                            title={`${stageWord(line, stage)}${done ? ` · ${clock(line.stages[stage]!.at)}` : ''}`}
                            className={cn(
                              'inline-flex size-6 shrink-0 items-center justify-center rounded-full',
                              done
                                ? stage === 'decided' && line.state === 'rejected'
                                  ? 'bg-danger text-white'
                                  : 'bg-success text-white'
                                : stopped
                                  ? 'bg-surface-sunken text-content-tertiary/40'
                                  : next
                                    ? cn(
                                        'ring-2',
                                        line.late === 'veryLate'
                                          ? 'animate-pulse bg-danger-subtle text-danger-text ring-danger'
                                          : line.late === 'late'
                                            ? 'animate-pulse bg-warning-subtle text-warning-text ring-warning'
                                            : 'bg-primary-subtle text-primary-text ring-primary',
                                      )
                                    : 'bg-surface-sunken text-content-tertiary',
                            )}
                          >
                            {STAGE_ICON[stage]}
                          </span>
                          {index < STAGES.length - 1 && (
                            <span className={cn('h-0.5 flex-1', line.stages[STAGES[index + 1]!] ? 'bg-success' : 'bg-border-subtle')} />
                          )}
                        </span>
                      );
                    })}
                  </span>
                  <span className="flex items-center justify-between gap-2 md:flex-col md:items-end">
                    <span className="flex flex-wrap items-center justify-end gap-1">
                      <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold', STATE_STYLE[line.state])}>
                        {t(`remitBoard.state.${line.state}`)}
                      </span>
                      {line.duplicates > 0 && (
                        <span title="رقم الحوالة نفسه على حوالة أخرى خلال الشهر — تأكد قبل الصرف" className="rounded-full bg-danger px-1.5 py-0.5 text-[10px] font-bold text-white">
                          ⚠️ مكررة
                        </span>
                      )}
                      {line.auto && (
                        <span title={t('remitBoard.autoHint')} className="rounded-full bg-success-subtle px-1.5 py-0.5 text-[10px] font-bold text-success-text">
                          {t('remitBoard.auto')}
                        </span>
                      )}
                      {line.agentSaid === 'no' && (line.state === 'checking' || line.state === 'new') && (
                        <span className="rounded-full bg-danger-subtle px-1.5 py-0.5 text-[10px] font-bold text-danger-text">
                          {t('remitBoard.agentNo')}
                        </span>
                      )}
                    </span>
                    {line.waited !== null && line.state !== 'done' && line.state !== 'rejected' && (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums',
                          line.late === 'veryLate' ? 'text-danger-text' : line.late === 'late' ? 'text-warning-text' : 'text-content-tertiary',
                        )}
                      >
                        <Clock className="size-3" />
                        {waitedText(line.waited, t)}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* The whole of one, beside the list. */}
      {opened && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true">
          <button type="button" aria-label={t('common.close')} onClick={() => setOpen(null)} className="absolute inset-0 bg-black/30 backdrop-blur-[1px]" />
          <div className="relative flex h-full w-full max-w-md flex-col bg-surface-sunken shadow-[var(--shadow-lg)]">
            <div className="flex shrink-0 items-center justify-between border-b border-border-subtle bg-surface px-3 py-2.5">
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold text-content">
                  {opened.customerName ?? shownPhone(opened.customerPhone) ?? '—'}
                </span>
                <span className="block text-[11px] text-content-tertiary">
                  {t(opened.direction === 'OUT' ? 'inbox.out.short' : 'inbox.out.inShort')} · {networkLabel(t, opened.network)}
                  {opened.beneficiaryName && ` → ${opened.beneficiaryName}`} · {locale === 'ar' ? opened.owner.nameAr : opened.owner.nameEn}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setOpen(null)}
                aria-label={t('common.close')}
                className="inline-flex size-9 items-center justify-center rounded-full text-content-secondary hover:bg-surface-sunken"
              >
                <X className="size-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              {opened.imageId && (
                <a href={`/api/inbox/images/${opened.imageId}`} target="_blank" rel="noopener noreferrer" className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/inbox/images/${opened.imageId}`} alt="" className="max-h-64 w-full rounded-xl bg-surface object-contain ring-1 ring-border-subtle" />
                </a>
              )}

              {opened.deal && (
                <div className="space-y-1 rounded-xl bg-surface p-3 text-sm ring-1 ring-border-subtle">
                  <p className="ltr-content flex flex-wrap items-baseline gap-x-1 font-bold tabular-nums text-content">
                    <Money value={opened.deal.fromAmount} currency={opened.deal.fromCurrency} />
                    <span className="text-content-tertiary">→</span>
                    <Money value={opened.deal.toAmount} currency={opened.deal.toCurrency} />
                  </p>
                  <p className="text-xs text-content-secondary">
                    {opened.deal.bank
                      ? `${opened.deal.channel ?? ''}${opened.deal.account ? ` · ${opened.deal.account}` : ''}`
                      : t('inbox.remit.cash')}
                  </p>
                  <Link href={`/manage/transactions/${opened.deal.id}`} className="ltr-content inline-flex items-center gap-1 font-mono text-xs text-primary-text hover:underline">
                    {opened.deal.reference}
                    <ExternalLink className="size-3" />
                  </Link>
                </div>
              )}

              {/* Every step, when and by whom. */}
              <ol className="space-y-0 rounded-xl bg-surface p-3 ring-1 ring-border-subtle">
                {STAGES.map((stage, index) => {
                  const done = opened.stages[stage];
                  const before = index > 0 ? opened.stages[STAGES[index - 1]!] : undefined;
                  const took = done && before ? Math.round((new Date(done.at).getTime() - new Date(before.at).getTime()) / 60_000) : null;
                  return (
                    <li key={stage} className="relative flex gap-3 pb-4 last:pb-0">
                      {index < STAGES.length - 1 && (
                        <span className={cn('absolute start-3 top-7 h-[calc(100%-1.5rem)] w-0.5', opened.stages[STAGES[index + 1]!] ? 'bg-success' : 'bg-border-subtle')} />
                      )}
                      <span
                        className={cn(
                          'relative inline-flex size-6 shrink-0 items-center justify-center rounded-full',
                          done
                            ? stage === 'decided' && opened.state === 'rejected'
                              ? 'bg-danger text-white'
                              : 'bg-success text-white'
                            : 'bg-surface-sunken text-content-tertiary',
                        )}
                      >
                        {STAGE_ICON[stage]}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className={cn('text-sm font-semibold', done ? 'text-content' : 'text-content-tertiary')}>
                            {stage === 'decided' && opened.state === 'rejected' ? stageWord(opened, 'rejected') : stageWord(opened, stage)}
                          </span>
                          {done && (
                            <span className="shrink-0 text-[11px] tabular-nums text-content-tertiary">
                              <DateText value={done.at} withTime />
                            </span>
                          )}
                        </span>
                        {done?.by && <span className="block text-xs text-content-secondary">{done.by}</span>}
                        {done?.note && <span className="mt-0.5 block whitespace-pre-wrap rounded-md bg-surface-sunken px-2 py-1 text-xs text-content-secondary">{done.note}</span>}
                        {took !== null && took > 0 && (
                          <span className="text-[10px] text-content-tertiary">+{waitedText(took, t)}</span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ol>

              {/* Sent to their bank, and not told yet: the receipt sent to them now. */}
              {opened.stages.paid && !opened.stages.told && opened.deal?.bank && (
                <button
                  type="button"
                  disabled={telling}
                  onClick={() => void tell(opened.id)}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-success px-3 py-2.5 text-sm font-semibold text-white hover:bg-success/90 disabled:opacity-60"
                >
                  <Send className="size-4" />
                  {telling ? t('remitBoard.telling') : t('remitBoard.tell')}
                </button>
              )}
              {/* What the bot read and the customer said: how they want it, and its number. */}
              {opened.note && (
                <p className="whitespace-pre-wrap rounded-xl bg-surface p-3 text-xs text-content-secondary ring-1 ring-border-subtle">{opened.note}</p>
              )}

              {/* Done from here, as the teller would: sent to the agent, decided, or put aside. */}
              {opened.direction === 'IN' && (opened.state === 'new' || opened.state === 'stale') && (
                <div className="space-y-2 rounded-xl bg-surface p-3 ring-1 ring-border-subtle">
                  <select
                    value={sendTo}
                    onFocus={loadGroups}
                    onChange={(event) => setSendTo(event.target.value)}
                    className="h-10 w-full rounded-lg bg-surface-sunken px-3 text-sm text-content ring-1 ring-border-subtle"
                  >
                    <option value="">{opened.country ? `مجموعة ${opened.country} (حسب التوجيه)` : 'حسب الدولة (من التوجيه)'}</option>
                    {(groups ?? []).map((group) => (
                      <option key={group.chat} value={group.chat}>
                        {group.name} — {group.countries.join('، ')}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => void act({ action: 'send', id: opened.id, group: sendTo || null }, 'أُرسلت للوكيل')}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-sm font-semibold text-content-inverse hover:bg-primary-hover disabled:opacity-60"
                  >
                    <Send className="size-4" />
                    إرسال للوكيل
                  </button>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => void act({ action: 'dismiss', id: opened.id }, 'وُضعت في المهملة')}
                    className="flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-content-secondary ring-1 ring-border-subtle hover:bg-surface-sunken disabled:opacity-60"
                  >
                    <Archive className="size-4" />
                    ليست حوالة / إلى المهملة
                  </button>
                </div>
              )}
              {opened.state === 'checking' && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => void act({ action: 'decide', id: opened.id, decision: 'CONFIRMED' }, 'تأكدت الحوالة')}
                    className="flex items-center justify-center gap-2 rounded-xl bg-success px-3 py-2.5 text-sm font-semibold text-white hover:bg-success/90 disabled:opacity-60"
                  >
                    <CheckCircle2 className="size-4" />
                    تأكيد
                  </button>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => void act({ action: 'decide', id: opened.id, decision: 'REJECTED' }, 'رُفضت الحوالة')}
                    className="flex items-center justify-center gap-2 rounded-xl bg-danger-subtle px-3 py-2.5 text-sm font-semibold text-danger-text hover:bg-danger-subtle/80 disabled:opacity-60"
                  >
                    <XCircle className="size-4" />
                    رفض
                  </button>
                </div>
              )}
              {opened.state === 'dismissed' && (
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => void act({ action: 'dismiss', id: opened.id, back: true }, 'عادت إلى الواردة')}
                  className="flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-content ring-1 ring-border-subtle hover:bg-surface-sunken disabled:opacity-60"
                >
                  <Undo2 className="size-4" />
                  إرجاع إلى الواردة
                </button>
              )}
              {opened.mine && opened.source === 'teller' && (
                <Link
                  href={`/manage/inbox?notice=${encodeURIComponent(opened.id)}&chat=${encodeURIComponent(opened.chatId)}`}
                  className="flex items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-sm font-semibold text-content-inverse hover:bg-primary-hover"
                >
                  <MessageSquareReply className="size-4" />
                  {t('remitBoard.openChat')}
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
