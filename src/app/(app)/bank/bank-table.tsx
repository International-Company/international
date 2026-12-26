'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  UserCheck,
  CircleHelp,
  CheckCircle2,
  CheckSquare,
  Copy,
  CornerUpRight,
  PictureInPicture2,
  Inbox,
  RefreshCw,
  Search,
  Square,
  X,
  Wallet,
  Link2,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button, Card, EmptyState, Skeleton } from '@/ui/primitives';
import { Field, Input } from '@/ui/form';
import { ConfirmDialog, Dialog, useToast } from '@/ui/overlay';
import { Money } from '@/ui/display';
import { PartsBar, remainingOf } from './parts';
import { DateRangePicker, inRange, keyOf as dayOf, type DayRange } from '@/ui/date-range-picker';
import { cn } from '@/ui/utils';
import { BankMark, lateness } from './bank-view';
import { clockOf, dayKey, dayLabel } from './days';
import { keyOf, plainFigure, stateOf, type Desk, type Line, type LineState } from './desk-types';
import { DeskSearch, lineMatches } from './desk-search';
import { GroupsMenu, type GroupFigure } from './groups-menu';
import { AmountFilter, amountActive, amountMatches, figureOf, NO_AMOUNT, type AmountRange } from './amount-filter';
import { STATE_STYLE } from './transfer-detail';
import type { Group } from './forward-panel';

/**
 * The bank desk as an operations table: every transfer of the day in a row of
 * its own — when, which bank, the account, the name and the sum, each copied
 * with a tap where it stands — its state and how long it has waited, and the
 * two things done to it, passed on or sent, at the end of the row. Several are
 * ticked and sent together. A row opened shows the transfer in full beside the
 * table. Today's, unless other days are asked for; a search looks in every day.
 */

/** Where a transfer stands, as one small dot. */
const STATE_DOT: Record<LineState, string> = {
  waiting: 'bg-warning',
  forwarded: 'bg-primary',
  done: 'bg-success',
  reversed: 'bg-danger',
  message: 'bg-content-tertiary',
};

/** Where a transfer stands, as a bank's log writes it: a soft pill. */
const STATE_PILL: Record<LineState, string> = {
  waiting: 'bg-warning-subtle/70 text-warning-text',
  forwarded: 'bg-primary-subtle/70 text-primary-text',
  done: 'bg-success-subtle/70 text-success-text',
  reversed: 'bg-danger-subtle/70 text-danger-text',
  message: 'bg-surface-sunken text-content-secondary',
};

type Show = 'all' | 'open' | 'waiting' | 'forwarded' | 'wallet' | 'done' | 'messages' | 'unsorted' | 'partial' | 'short' | 'remain';

/** Handed to a teller's wallet and not sent yet: it waits on that teller, not on the desk. */
const inWallet = (line: Line) => line.wallet?.status === 'ASSIGNED' && (stateOf(line) === 'waiting' || stateOf(line) === 'forwarded');
/** Sent from a wallet: handed to it, or carried out in its group. */
const fromWallet = (line: Line) => Boolean(line.wallet) && stateOf(line) === 'done';

/**
 * A message of the bank group that looks like a transfer — it carries an
 * account or a phone, a run of six digits or more — but the bot could not put
 * in the list: written in a shape it does not read. Talk ("تم ✅") is not one.
 */
const unsorted = (line: Line) =>
  stateOf(line) === 'message' && /\d{6,}/.test((line.text ?? '').replace(/[\s\-.]/g, ''));

const SHOWN: Record<Show, LineState[]> = {
  all: ['waiting', 'forwarded', 'done', 'reversed'],
  open: ['waiting', 'forwarded'],
  waiting: ['waiting'],
  forwarded: ['forwarded'],
  wallet: ['waiting', 'forwarded', 'done'],
  done: ['done', 'reversed'],
  messages: ['message'],
  unsorted: ['message'],
  partial: ['waiting', 'forwarded'],
  short: ['done'],
  remain: ['waiting', 'forwarded', 'done'],
};

const today = (): DayRange => {
  const key = dayOf(new Date());
  return { from: key, to: key };
};

const minutesSince = (at: string, now: number) => Math.max(0, Math.round((now - new Date(at).getTime()) / 60_000));

/**
 * Today's list and remainders as last read in this tab: shown the moment the
 * desk is opened again, while it is read afresh behind them. Held in memory
 * only — gone with the tab, never written to the browser's storage.
 */
let lastDesk: Desk | null = null;
let lastRemains: Line[] | null = null;

export function BankTable({
  selectedKey,
  onOpen,
  onSend,
  onFloat,
  onFresh,
  onExecuteRemainder,
  onFloatRemainder,
  onForward,
  executors,
  version,
  onChanged,
}: {
  selectedKey: string | null;
  /** Opens a transfer in full, beside the table. */
  onOpen: (line: Line) => void;
  /** Opens the "sent" confirmation for one transfer, with its receipt. */
  onSend: (line: Line) => void;
  /** Opens the transfer's floating window, above the bank's site. */
  onFloat?: (line: Line) => void;
  /** What is left of one, sent: with its receipt, or settled by hand. */
  onExecuteRemainder?: (line: Line) => void;
  /** What is left of one, in the floating window. */
  onFloatRemainder?: (line: Line) => void;
  /** The open transfer as the list read it again: what is left of it, where it stands. */
  onFresh?: (line: Line) => void;
  /** Opens the forward sheet for one transfer, with these groups ticked. */
  onForward: (line: Line, preset?: Group[]) => void;
  executors: Group[];
  version: number;
  onChanged: () => void;
}) {
  const { t, locale } = useLocale();
  const toast = useToast();
  // Today's list as last read, shown at once on coming back to the page while it is read again.
  const [desk, setDesk] = useState<Desk | null>(() => lastDesk);
  /** What is left of the transfers of the last fortnight, open or closed: the remainders' figure and list. */
  const [remains, setRemains] = useState<Line[] | null>(() => lastRemains);
  const [loading, setLoading] = useState(false);
  const [days, setDays] = useState<DayRange>(today);
  const [query, setQuery] = useState('');
  // Opened from the search at the top of the system: what was looked for, already in the box.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('q');
    if (asked?.trim()) setQuery(asked.trim());
  }, []);
  const [searched, setSearched] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [channel, setChannel] = useState<string | null>(null);
  /** Narrowed by the sums, and read largest or smallest first: held while the page is open, never kept. */
  const [amount, setAmount] = useState<AmountRange>(NO_AMOUNT);
  /** Only the transfers passed on to this group. */
  const [group, setGroup] = useState<string | null>(null);
  /** On the wallets card: only this teller's wallet. */
  const [walletId, setWalletId] = useState<string | null>(null);
  const [wallets, setWallets] = useState<{ id: string; name: string; teller: string; balance: string; currency: string }[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // A search asked to be shown in the list: every day, whatever day is chosen.
  useEffect(() => {
    setSearched(query.trim().length >= 2 ? query.trim() : '');
  }, [query]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const edge = (key: string, end: boolean) => {
        const [year, month, day] = key.split('-').map(Number) as [number, number, number];
        return (end ? new Date(year, month - 1, day, 23, 59, 59, 999) : new Date(year, month - 1, day)).toISOString();
      };
      const asked = searched
        ? `?${new URLSearchParams({ q: searched }).toString()}`
        : days.from || days.to
          ? `?${new URLSearchParams({
              ...(days.from ? { from: edge(days.from, false) } : {}),
              ...(days.to ? { to: edge(days.to, true) } : {}),
            }).toString()}`
          : '';
      const [read, left] = await Promise.all([
        api.get<Desk>(`/api/bank${asked}`),
        api.get<{ lines: Line[] }>('/api/bank/remainders').catch(() => null),
      ]);
      setDesk(read);
      if (left) setRemains(left.lines);
      // Only today's plain list is kept to show first: a search or other days are read fresh.
      if (!asked) {
        lastDesk = read;
        if (left) lastRemains = left.lines;
      }
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      );
      setDesk((current) => current ?? { waiting: [], sent: [] });
    } finally {
      setLoading(false);
      setNow(Date.now());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, searched, version]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 15_000);
    return () => clearInterval(timer);
  }, [load]);

  // The tellers' wallets and what each holds, read with the list while the wallets card is open.
  useEffect(() => {
    if (show !== 'wallet') {
      setWalletId(null);
      return;
    }
    api
      .get<{ wallets: { id: string; name: string; teller: string; balance: string; currency: string }[] }>('/api/ewallets/choices')
      .then((read) => setWallets(read.wallets))
      .catch(() => undefined);
  }, [show, desk]);

  const onToday = days.from === today().from && days.to === today().to;
  /** Still waiting from an earlier day, on today's list: it moves on with the days until it is sent. */
  const carried = useCallback(
    (line: Line) => onToday && !searched && dayKey(line.at) < (today().from ?? ''),
    [onToday, searched],
  );

  const everything = useMemo(() => {
    const listed = [
      ...((desk?.range ?? [...(desk?.waiting ?? []), ...(desk?.sent ?? [])]) as Line[]),
      ...((desk?.others ?? []) as Line[]),
    ].filter((line) => Boolean(searched) || inRange(dayKey(line.at), days));
    if (!onToday || searched) return listed;
    // Yesterday's unsent, and older: kept with the day they were recorded, waiting at the top of today.
    const seen = new Set(listed.map(keyOf));
    const older = ((desk?.waiting ?? []) as Line[]).filter((line) => carried(line) && !seen.has(keyOf(line)));
    return [...older, ...listed];
  }, [desk, days, searched, onToday, carried]);
  // The open transfer handed back as it is now, each time the list is read again.
  useEffect(() => {
    if (!selectedKey || !onFresh) return;
    const fresh = everything.find((line) => keyOf(line) === selectedKey);
    if (fresh) onFresh(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [everything, selectedKey]);
  const olderWaiting = everything.filter((line) => carried(line) && line.status === 'PENDING_TRANSFER' && !line.sentAt).length;

  /** The transfers within the sums asked for: the figures, groups, banks and list below are of these. */
  const shown = useMemo(() => everything.filter((line) => amountMatches(line, amount)), [everything, amount]);
  /** The currencies on the desk, the commonest first: the only ones the amount filter offers. */
  const currencies = useMemo(() => {
    const counts = new Map<string, number>();
    for (const line of everything) if (line.currency) counts.set(line.currency, (counts.get(line.currency) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([currency]) => currency);
  }, [everything]);
  const narrowed = amountActive(amount);

  // The figures across the top: how many, how many late, and what they come to.
  const figures = useMemo(() => {
    const of = (states: LineState[], wallet?: boolean) => {
      const lines = shown.filter(
        (line) => states.includes(stateOf(line)) && (wallet === undefined || inWallet(line) === wallet),
      );
      const sums = new Map<string, bigint>();
      for (const line of lines) {
        if (line.currency) sums.set(line.currency, (sums.get(line.currency) ?? 0n) + BigInt(line.amount || '0'));
      }
      const top = [...sums.entries()].sort((a, b) => (a[1] > b[1] ? -1 : 1))[0];
      return {
        count: lines.length,
        late: lines.filter((line) => lateness(line, now) !== 'ok').length,
        sum: top ? { currency: top[0], amount: top[1].toString() } : null,
      };
    };
    return {
      waiting: of(['waiting'], false),
      forwarded: of(['forwarded'], false),
      // In the wallets, and sent from them: what waits there and what was carried out there.
      wallet: (() => {
        const waiting = of(['waiting', 'forwarded'], true);
        const sent = shown.filter(fromWallet);
        const sums = new Map<string, bigint>();
        for (const line of [...shown.filter(inWallet), ...sent]) {
          if (line.currency) sums.set(line.currency, (sums.get(line.currency) ?? 0n) + BigInt(line.amount || '0'));
        }
        const top = [...sums.entries()].sort((a, b) => (a[1] > b[1] ? -1 : 1))[0];
        return { count: waiting.count + sent.length, late: waiting.late, sum: top ? { currency: top[0], amount: top[1].toString() } : null };
      })(),
      done: of(['done']),
      all: of(['waiting', 'forwarded', 'done']),
      messages: shown.filter((line) => stateOf(line) === 'message').length,
      // Sent in part and still open: how many, and what is left of them, in the money most of it is in.
      partial: (() => {
        const open = shown.filter((line) => line.paid && ['waiting', 'forwarded'].includes(stateOf(line)));
        const left = new Map<string, bigint>();
        for (const line of open) left.set(line.currency, (left.get(line.currency) ?? 0n) + remainingOf(line.amount, line.paid));
        const top = [...left.entries()].sort((a, b) => (a[1] > b[1] ? -1 : 1))[0];
        return { count: open.length, left: top ? { currency: top[0], amount: top[1].toString() } : null };
      })(),
      // Something left of it, sent in part or closed short: the remainders' figure.
      remain: (() => {
        const lines = (remains ?? []).filter((line) => remainingOf(line.amount, line.paid) > 0n && amountMatches(line, amount));
        const left = new Map<string, bigint>();
        for (const line of lines) left.set(line.currency, (left.get(line.currency) ?? 0n) + remainingOf(line.amount, line.paid));
        const top = [...left.entries()].sort((a, b) => (a[1] > b[1] ? -1 : 1))[0];
        return { count: lines.length, left: top ? { currency: top[0], amount: top[1].toString() } : null };
      })(),
      // Marked sent, but its receipts come to less than its sum.
      short: (() => {
        const lines = shown.filter(
          (line) => line.paid && stateOf(line) === 'done' && remainingOf(line.amount, line.paid) > 0n,
        );
        const left = new Map<string, bigint>();
        for (const line of lines) left.set(line.currency, (left.get(line.currency) ?? 0n) + remainingOf(line.amount, line.paid));
        const top = [...left.entries()].sort((a, b) => (a[1] > b[1] ? -1 : 1))[0];
        return { count: lines.length, left: top ? { currency: top[0], amount: top[1].toString() } : null };
      })(),
      unsorted: shown.filter(unsorted).length,
    };
  }, [shown, now, remains, amount]);

  /*
   * Each group transfers are passed on to: how many it holds not yet sent and
   * what is left of them, by currency, and how many went through it in the
   * days shown. The pinned groups are named even when they hold nothing.
   */
  const groupFigures = useMemo((): GroupFigure[] => {
    const byName = new Map<string, { count: number; done: number; sums: Map<string, bigint> }>();
    const of = (name: string) => {
      let row = byName.get(name);
      if (!row) byName.set(name, (row = { count: 0, done: 0, sums: new Map() }));
      return row;
    };
    for (const entry of executors) of(entry.name);
    for (const line of shown) {
      const names = [...new Set((line.forwardedTo ?? []).map((entry) => entry.group))];
      if (names.length === 0) continue;
      const state = stateOf(line);
      for (const name of names) {
        const row = of(name);
        if (state === 'forwarded') {
          row.count += 1;
          if (line.currency) {
            row.sums.set(line.currency, (row.sums.get(line.currency) ?? 0n) + remainingOf(line.amount, line.paid));
          }
        } else if (state === 'done') {
          row.done += 1;
        }
      }
    }
    return [...byName.entries()]
      .map(([name, row]) => ({
        name,
        count: row.count,
        done: row.done,
        sums: [...row.sums.entries()]
          .sort((a, b) => (a[1] > b[1] ? -1 : 1))
          .map(([currency, amount]) => ({ currency, amount: amount.toString() })),
      }))
      .sort((a, b) => b.count - a.count || b.done - a.done || a.name.localeCompare(b.name, 'ar'));
  }, [shown, executors]);

  const banks = useMemo(() => {
    const totals = new Map<string, number>();
    for (const line of shown) {
      if (stateOf(line) === 'message') continue;
      totals.set(line.channel ?? '—', (totals.get(line.channel ?? '—') ?? 0) + 1);
    }
    return [...totals.entries()].sort((a, b) => b[1] - a[1]);
  }, [shown]);

  const needle = query.trim();
  const rows = (show === 'remain' ? (remains ?? []).filter((line) => remainingOf(line.amount, line.paid) > 0n && amountMatches(line, amount)) : shown)
    .filter((line) => show === 'remain' || SHOWN[show].includes(stateOf(line)) && (show !== 'partial' || Boolean(line.paid)) && (show !== 'short' || remainingOf(line.amount, line.paid) > 0n && Boolean(line.paid)))
    .filter((line) => show !== 'unsorted' || unsorted(line))
    // In a wallet: its own card, not the desk's waiting ones.
    .filter((line) => (show === 'wallet' ? inWallet(line) || fromWallet(line) : show === 'waiting' || show === 'forwarded' ? !inWallet(line) : true))
    .filter((line) => show !== 'wallet' || !walletId || line.wallet?.drawerId === walletId)
    .filter((line) => !channel || (line.channel ?? '—') === channel)
    .filter((line) => !group || (line.forwardedTo ?? []).some((entry) => entry.group === group))
    // Matched as the search box matches: any name or number, however it is spelt.
    .filter((line) => !needle || lineMatches(line, needle))
    // What waits first, the longest waiting at the top; then what was sent, newest first.
    .sort((a, b) => {
      const openA = stateOf(a) === 'waiting' || stateOf(a) === 'forwarded';
      const openB = stateOf(b) === 'waiting' || stateOf(b) === 'forwarded';
      if (openA !== openB) return openA ? -1 : 1;
      // Asked for by sum: the largest or the smallest first, within what waits and within each day.
      if (amount.order !== 'oldest') {
        const gap = figureOf(a, amount) - figureOf(b, amount);
        if (gap !== 0n) return (amount.order === 'largest' ? gap < 0n : gap > 0n) ? 1 : -1;
      }
      return openA
        ? new Date(a.at).getTime() - new Date(b.at).getTime()
        : new Date(b.sentAt ?? b.at).getTime() - new Date(a.sentAt ?? a.at).getTime();
    });


  /*
   * As a bank's log reads: what is still under way at the top, then what went,
   * a day at a time — each with how many and what they came to.
   */
  const underWay = (line: Line) => stateOf(line) === 'waiting' || stateOf(line) === 'forwarded';
  const sections: { key: string; title: string; lines: Line[] }[] = [];
  const pendingRows = rows.filter(underWay);
  if (pendingRows.length) sections.push({ key: 'pending', title: t('bankLog.pending'), lines: pendingRows });
  for (const line of rows.filter((entry) => !underWay(entry))) {
    const day = dayKey(line.sentAt ?? line.at);
    let section = sections.find((entry) => entry.key === day);
    if (!section) {
      section = {
        key: day,
        title: dayLabel(day, locale, { today: t('bank.period.today'), yesterday: t('bank.period.yesterday') }),
        lines: [],
      };
      sections.push(section);
    }
    section.lines.push(line);
  }
  /** A section's sum, in the money most of it is in; others counted beside it. */
  const sumOf = (lines: Line[]) => {
    const sums = new Map<string, bigint>();
    for (const line of lines) if (line.currency) sums.set(line.currency, (sums.get(line.currency) ?? 0n) + BigInt(line.amount || '0'));
    return [...sums.entries()].sort((a, b) => (a[1] > b[1] ? -1 : 1));
  };
  const SectionTotal = ({ lines }: { lines: Line[] }) => {
    const sums = sumOf(lines);
    return (
      <span className="flex items-center gap-2 text-[11px] font-medium text-content-tertiary">
        <span>{t('bankLog.count', { count: lines.length })}</span>
        {sums.slice(0, 2).map(([currency, amount]) => (
          <span key={currency} className="ltr-content tabular-nums text-content-secondary">
            <Money value={amount.toString()} currency={currency} />
          </span>
        ))}
      </span>
    );
  };

  // Ticked: only those still waiting can be sent together.
  const pendingOf = (line: Line) => line.status === 'PENDING_TRANSFER' && !line.sentAt && line.source !== 'message';
  const ticked = rows.filter((line) => checked.has(keyOf(line)));
  const tickable = rows.filter(pendingOf);
  const allTicked = tickable.length > 0 && tickable.every((line) => checked.has(keyOf(line)));
  const toggle = (line: Line) =>
    setChecked((current) => {
      const next = new Set(current);
      const key = keyOf(line);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  /** A forwarded transfer asked after in the group it went to: the bot answers its copy, marked ❓. */
  const [inquiring, setInquiring] = useState<string | null>(null);
  /** The transfer being asked after, and the words to ask it with. */
  const [asking, setAsking] = useState<{ line: Line; text: string } | null>(null);
  const inquire = (line: Line) => setAsking({ line, text: t('bankAsk.default') });
  const sendInquiry = async () => {
    if (!asking?.line.messageId) return;
    const line = asking.line;
    setInquiring(keyOf(line));
    try {
      const result = await api.post<{ asked: string[] }>(`/api/bank/groups/messages/${line.messageId}/inquire`, {
        text: asking.text,
      });
      toast.success(t('bankAsk.done'), result.asked.join('، '));
      setAsking(null);
      onChanged();
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      );
    } finally {
      setInquiring(null);
    }
  };
  /** The last time it was asked after, as the line shows it. */
  const askedOf = (line: Line) =>
    (line.forwardedTo ?? [])
      .filter((entry) => entry.inquiredAt)
      .sort((a, b) => new Date(b.inquiredAt!).getTime() - new Date(a.inquiredAt!).getTime())[0] ?? null;

  const copy = (value: string, what: string) => {
    void navigator.clipboard?.writeText(value);
    toast.success(t('bank.copied'), what);
  };

  const copyTicked = () => {
    const text = ticked
      .map((line) => [line.account, line.name, plainFigure(line.amount), line.channel].filter(Boolean).join('\n'))
      .join('\n\n');
    copy(text, t('bankTable.copiedMany', { count: ticked.length }));
  };

  /*
   * Merged into one: two or more waiting of one currency, a deal's or a
   * group's request, none handed to a wallet or merged already. Where it goes
   * is the first one's, to be put right before it is sent.
   */
  const mergeable =
    ticked.length >= 2 &&
    ticked.every(
      (line) =>
        pendingOf(line) &&
        (line.source === 'group' || (line.source ?? 'deal') === 'deal') &&
        !line.wallet &&
        !line.mergedInto &&
        !line.merged &&
        !(line.paid && line.paid !== '0') &&
        line.currency === ticked[0]!.currency,
    );
  const [merging, setMerging] = useState<{ account: string; name: string; channel: string } | null>(null);
  const [mergeBusy, setMergeBusy] = useState(false);
  const mergeTotal = ticked.reduce((sum, line) => sum + BigInt(line.amount), 0n);
  const openMerge = () => {
    const first = ticked.find((line) => line.account) ?? ticked[0]!;
    setMerging({ account: first.account ?? '', name: first.name ?? '', channel: first.channel ?? '' });
  };
  const mergeTicked = async () => {
    if (!merging) return;
    setMergeBusy(true);
    try {
      await api.post('/api/bank/merge', {
        action: 'merge',
        lines: ticked.map((line) => ({ kind: line.source === 'group' ? 'request' : 'deal', id: line.id })),
        account: merging.account.trim(),
        name: merging.name.trim() || null,
        channel: merging.channel.trim() || null,
      });
      toast.success(t('bankMerge.done', { count: ticked.length }));
      setMerging(null);
      setChecked(new Set());
      onChanged();
      void load();
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      );
    } finally {
      setMergeBusy(false);
    }
  };

  /** Sent, all of them: as the desk's button, without a receipt each. */
  const sendTicked = async () => {
    setSending(true);
    let done = 0;
    for (const line of ticked.filter(pendingOf)) {
      const url =
        line.source === 'group'
          ? `/api/bank/requests/${line.id}`
          : line.source === 'tiktok'
            ? `/api/bank/tiktok/${line.id}`
            : `/api/bank/${line.id}`;
      try {
        await api.post(url, { receipt: null });
        done += 1;
      } catch {
        // One refused does not stop the rest; it stays ticked, so it can be seen.
      }
    }
    setSending(false);
    setConfirming(false);
    setChecked(new Set());
    toast.success(t('bankTable.sentMany', { count: done }));
    onChanged();
    void load();
  };

  /** A wait as the counter says it: "7 د", "1 س 20 د", "2 ي 3 س". */
  const waitedFor = (minutes: number) =>
    minutes < 60
      ? t('bankTrack.minutes', { n: minutes })
      : minutes < 24 * 60
        ? t('bankTrack.hours', { h: Math.floor(minutes / 60), m: minutes % 60 })
        : t('bankTrack.days', { d: Math.floor(minutes / 1440), h: Math.floor((minutes % 1440) / 60) });

  const waitedChip = (line: Line) => {
    const state = stateOf(line);
    if (state === 'done' || state === 'reversed') {
      return line.sentAt ? (
        <span className="whitespace-nowrap text-[11px] tabular-nums text-content-tertiary">✓ {clockOf(line.sentAt)}</span>
      ) : null;
    }
    if (state === 'message') return null;
    const late = lateness(line, now);
    return (
      <span
        className={cn(
          'whitespace-nowrap text-[12px] tabular-nums',
          late === 'veryLate'
            ? 'font-semibold text-danger-text'
            : late === 'late'
              ? 'font-semibold text-warning-text'
              : 'text-content-tertiary',
        )}
      >
        {waitedFor(minutesSince(line.at, now))}
      </span>
    );
  };

  /**
   * A value copied with a tap. `fit`: a name may be cut short; a sum never is —
   * it is read aloud and typed into the bank — and an account wraps whole.
   */
  const CopyCell = ({
    value,
    label,
    children,
    className,
    fit = 'cut',
  }: {
    value: string | null;
    label: string;
    children: ReactNode;
    className?: string;
    fit?: 'cut' | 'whole' | 'wrap';
  }) =>
    value ? (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          copy(value, label);
        }}
        title={`${t('bankTable.copy')} ${label}`}
        className={cn(
          'group/copy inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-start transition-colors hover:bg-primary-subtle/60',
          className,
        )}
      >
        <span className={cn('min-w-0', fit === 'cut' ? 'truncate' : fit === 'whole' ? 'whitespace-nowrap' : 'break-all')}>{children}</span>
        <Copy className="size-3 shrink-0 text-primary-text opacity-0 transition-opacity group-hover/copy:opacity-70" />
      </button>
    ) : (
      <span className="px-1.5 text-content-tertiary">—</span>
    );

  const Actions = ({ line }: { line: Line }) => {
    const state = stateOf(line);
    if (state === 'message') {
      return (
        <span className="flex items-center justify-end">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpen(line);
            }}
            className="inline-flex h-8 items-center rounded-lg bg-warning-subtle px-3 text-xs font-semibold text-warning-text transition-colors hover:bg-warning hover:text-white"
          >
            {t('bankFeed.addToList')}
          </button>
        </span>
      );
    }
    if (line.paid && remainingOf(line.amount, line.paid) > 0n && (onExecuteRemainder || onFloatRemainder)) {
      return (
        <span className="flex items-center justify-end gap-1">
          {line.messageId && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onForward(line);
              }}
              title={t('bankRem.forward')}
              aria-label={t('bankRem.forward')}
              className="inline-flex size-8 items-center justify-center rounded-lg text-content-tertiary transition-colors hover:bg-surface-sunken hover:text-primary-text"
            >
              <CornerUpRight className="size-4" />
            </button>
          )}
          {onFloatRemainder && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onFloatRemainder(line);
              }}
              title={t('bankSent.floatRow')}
              aria-label={t('bankSent.floatRow')}
              className="inline-flex size-8 items-center justify-center rounded-lg text-content-tertiary transition-colors hover:bg-surface-sunken hover:text-primary-text"
            >
              <PictureInPicture2 className="size-4" />
            </button>
          )}
          {onExecuteRemainder && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onExecuteRemainder(line);
              }}
              className="inline-flex h-8 items-center whitespace-nowrap rounded-lg bg-warning-subtle px-3 text-xs font-semibold text-warning-text transition-colors hover:bg-warning hover:text-white"
            >
              {t('bankRem.execute')}
            </button>
          )}
        </span>
      );
    }
    if (state !== 'waiting' && state !== 'forwarded') return null;
    return (
      <span className="flex items-center justify-end gap-1">
        {line.messageId && executors[0] && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onForward(line, [executors[0]!]);
            }}
            title={t('bankTable.forwardTo', { group: executors[0].name })}
            className="inline-flex size-8 items-center justify-center rounded-lg text-content-tertiary transition-colors hover:bg-surface-sunken hover:text-primary-text"
          >
            <CornerUpRight className="size-4" />
          </button>
        )}
        {line.messageId && !executors[0] && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onForward(line);
            }}
            title={t('bankDesk.forwardTab')}
            className="inline-flex size-8 items-center justify-center rounded-lg text-content-tertiary transition-colors hover:bg-surface-sunken hover:text-primary-text"
          >
            <CornerUpRight className="size-4" />
          </button>
        )}
        {state === 'forwarded' && line.messageId && (
          <button
            type="button"
            disabled={inquiring === keyOf(line)}
            onClick={(event) => {
              event.stopPropagation();
              inquire(line);
            }}
            title={t('bankAsk.hint')}
            aria-label={t('bankAsk.button')}
            className="inline-flex size-8 items-center justify-center rounded-lg text-content-tertiary transition-colors hover:bg-warning-subtle hover:text-warning-text disabled:animate-pulse"
          >
            <CircleHelp className="size-4" />
          </button>
        )}
        {onFloat && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onFloat(line);
            }}
            title={t('bankSent.floatRow')}
            aria-label={t('bankSent.floatRow')}
            className="inline-flex size-8 items-center justify-center rounded-lg text-content-tertiary transition-colors hover:bg-surface-sunken hover:text-primary-text"
          >
            <PictureInPicture2 className="size-4" />
          </button>
        )}
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onSend(line);
          }}
          title={t('bank.markSent')}
          className="inline-flex h-8 items-center whitespace-nowrap rounded-lg bg-success-subtle px-3 text-xs font-semibold text-success-text transition-colors hover:bg-success hover:text-white"
        >
          {t('bankTable.done')}
        </button>
      </span>
    );
  };

  /** Handed to a teller's wallet: whose — waiting there, or sent from it. */
  const walletChip = (line: Line) =>
    line.wallet && (inWallet(line) || line.wallet.status === 'DONE') ? (
      <span className="inline-flex max-w-[10rem] items-center gap-1 truncate font-medium text-success-text">
        <Wallet className="size-3 shrink-0" />
        {t(line.wallet.status === 'DONE' ? 'bankTable.fromWallet' : 'bankTable.inWallet', { name: line.wallet.teller })}
      </span>
    ) : null;

  /** A remittance paid out by bank: the agent who checked it. */
  const agentChip = (line: Line) =>
    line.agent ? (
      <span
        className="inline-flex max-w-[12rem] items-center gap-1 truncate font-medium text-primary-text"
        title={
          t('bankTable.agentChecked', { name: line.agent.name }) +
          (line.agent.confirmedBy ? ` · ${t('bankTable.agentConfirmedBy', { name: line.agent.confirmedBy })}` : '')
        }
      >
        <UserCheck className="size-3 shrink-0" />
        {t('bankTable.agent', { name: line.agent.name })}
      </span>
    ) : null;

  /** A merged transfer, and how many it carries. */
  const mergedChip = (line: Line) =>
    line.merged ? (
      <span className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-primary-text">
        <Link2 className="size-3 shrink-0" />
        {t('bankMerge.chip', { count: line.merged.parts.length })}
      </span>
    ) : line.mergedInto ? (
      <span className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-content-tertiary">
        <Link2 className="size-3 shrink-0" />
        {t('bankMerge.insideChip')}
      </span>
    ) : null;

  const stateChip = (line: Line) => {
    const state = stateOf(line);
    return (
      <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium', STATE_PILL[state])}>
        <span className={cn('size-1.5 rounded-full', STATE_DOT[state])} aria-hidden />
        {t(STATE_STYLE[state].key)}
      </span>
    );
  };

  return (
    <div className="space-y-3">
      {/* --- The day's figures, each a filter --- */}
      <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-4 sm:overflow-visible sm:px-0 sm:pb-0 xl:grid-cols-7">
        {(
          [
            { key: 'all', label: t('bankTable.all'), bar: 'bg-primary', count: figures.all.count, late: figures.all.late, sum: figures.all.sum },
            { key: 'waiting', label: t('bankDesk.state.waiting'), bar: 'bg-warning', count: figures.waiting.count, late: figures.waiting.late, sum: figures.waiting.sum },
            { key: 'forwarded', label: t('bankDesk.state.forwarded'), bar: 'bg-primary', count: figures.forwarded.count, late: figures.forwarded.late, sum: figures.forwarded.sum },
            { key: 'wallet', label: t('bankTable.inWallets'), bar: 'bg-success', count: figures.wallet.count, late: figures.wallet.late, sum: figures.wallet.sum, hint: t('bankTable.inWalletsHint') },
            { key: 'done', label: t('bankDesk.state.done'), bar: 'bg-success', count: figures.done.count, late: 0, sum: figures.done.sum },
            { key: 'remain', label: t('bankRem.card'), bar: 'bg-warning', count: figures.remain.count, late: 0, sum: figures.remain.left, left: true, tone: figures.remain.count > 0 ? 'text-warning-text' : undefined, hint: t('bankRem.cardHint') },
            { key: 'unsorted', label: t('bankTable.unsorted'), bar: 'bg-danger', count: figures.unsorted, late: 0, sum: null, tone: figures.unsorted > 0 ? 'text-danger-text' : undefined, hint: t('bankTable.unsortedHint') },
          ] as { key: Show; label: string; bar: string; count: number; late: number; sum: { amount: string; currency: string } | null; left?: boolean; tone?: string; hint?: string }[]
        ).map((stat) => {
          const picked = show === stat.key;
          const whole = Math.max(figures.all.count, 1);
          const share = stat.key === 'all' ? (figures.all.count ? 100 : 0) : Math.min(100, Math.round((stat.count / whole) * 100));
          return (
            <button
              key={stat.key}
              type="button"
              onClick={() => setShow(picked && stat.key !== 'all' ? 'all' : stat.key)}
              aria-pressed={picked}
              title={stat.hint}
              className={cn(
                'group relative flex min-w-[9.5rem] shrink-0 snap-start flex-col rounded-2xl bg-surface p-3.5 text-start ring-1 transition-all duration-200 sm:min-w-0 sm:p-4',
                picked
                  ? 'shadow-[0_8px_24px_-12px_rgb(37_99_235/0.45)] ring-2 ring-primary'
                  : 'shadow-[0_1px_2px_rgb(15_23_42/0.05)] ring-border-subtle hover:-translate-y-0.5 hover:shadow-[0_10px_24px_-14px_rgb(15_23_42/0.3)]',
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className={cn('truncate text-[12px] font-medium', picked ? 'text-primary-text' : 'text-content-secondary')}>{stat.label}</span>
                {stat.late > 0 && (
                  <span className="shrink-0 rounded-full bg-danger-subtle px-2 py-0.5 text-[10px] font-semibold tabular-nums text-danger-text">
                    {t('bankTable.lateCount', { count: stat.late })}
                  </span>
                )}
              </span>
              <span className={cn('mt-2.5 text-[26px] font-semibold leading-none tabular-nums tracking-tight sm:text-[30px]', stat.tone ?? 'text-content')}>
                {desk ? stat.count : '…'}
              </span>
              <span className="mt-2 flex min-h-[16px] flex-wrap items-center gap-x-1 text-[12px] text-content-tertiary">
                {stat.sum && (
                  <>
                    {stat.left && t('bankParts.left')}
                    <Money value={stat.sum.amount} currency={stat.sum.currency} />
                  </>
                )}
              </span>
              <span className="mt-3 block h-1 overflow-hidden rounded-full bg-surface-sunken" aria-hidden>
                <span className={cn('block h-full rounded-full transition-all duration-500', stat.bar)} style={{ width: `${share}%` }} />
              </span>
            </button>
          );
        })}
      </div>

      {/* --- On the wallets card: each teller's wallet, what it holds or is owed, and a filter --- */}
      {show === 'wallet' && wallets && wallets.length > 0 && (
        <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
          {[{ id: null as string | null }, ...wallets].map((entry) => {
            const picked = walletId === entry.id;
            const wallet = 'teller' in entry ? entry : null;
            const count = everything.filter(
              (line) => (inWallet(line) || fromWallet(line)) && (!wallet || line.wallet?.drawerId === wallet.id),
            ).length;
            const balance = wallet ? BigInt(wallet.balance || '0') : 0n;
            return (
              <button
                key={entry.id ?? 'all'}
                type="button"
                onClick={() => setWalletId(picked ? null : entry.id)}
                aria-pressed={picked}
                className={cn(
                  'flex min-w-[9rem] shrink-0 snap-start flex-col rounded-xl bg-surface px-3 py-2 text-start ring-1 transition-colors',
                  picked ? 'ring-2 ring-primary' : 'ring-border-subtle hover:bg-surface-sunken',
                )}
              >
                <span className={cn('truncate text-[13px] font-semibold', picked ? 'text-primary-text' : 'text-content')}>
                  {wallet ? wallet.teller || wallet.name : t('bankTable.allWallets')}
                </span>
                {wallet && (
                  <span className={cn('mt-1 flex items-center gap-1 text-[12px] tabular-nums', balance < 0n ? 'text-danger-text' : 'text-content-secondary')}>
                    {t(balance < 0n ? 'bankTable.walletOwed' : 'bankTable.walletHolds')}
                    <Money value={(balance < 0n ? -balance : balance).toString()} currency={wallet.currency} />
                  </span>
                )}
                <span className="mt-0.5 text-[11px] text-content-tertiary">{t('bankTable.walletLines', { count })}</span>
              </button>
            );
          })}
        </div>
      )}

      <Card className="overflow-clip p-0">
        {/* --- Finding: the search, the days, the bank, the rest of the group's talk --- */}
        <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle p-2.5">
          {/* Results under the box as it is typed; the list below only when asked to show them all. */}
          <DeskSearch lines={everything} applied={query} onApply={setQuery} onOpen={onOpen} />
          <DateRangePicker value={days} onChange={setDays} className="h-10" />
          <select
            value={channel ?? ''}
            onChange={(event) => setChannel(event.target.value || null)}
            className="h-10 rounded-xl bg-surface-sunken px-3 text-sm font-semibold text-content outline-none ring-1 ring-border-subtle"
            aria-label={t('bankTable.bank')}
          >
            <option value="">{t('bankTable.allBanks')}</option>
            {banks.map(([name, count]) => (
              <option key={name} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>
          <GroupsMenu groups={groupFigures} value={group} onChange={setGroup} />
          <AmountFilter value={amount} onChange={setAmount} currencies={currencies} />
          <button
            type="button"
            onClick={() => setShow(show === 'messages' ? 'all' : 'messages')}
            aria-pressed={show === 'messages'}
            className={cn(
              'inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold ring-1',
              show === 'messages' ? 'bg-primary-subtle text-primary-text ring-primary/30' : 'text-content-secondary ring-border-subtle hover:bg-surface-sunken',
            )}
          >
            {t('bankDesk.show.messages')}
            <span className="tabular-nums opacity-70">{figures.messages}</span>
          </button>
          <button
            type="button"
            onClick={() => void load()}
            aria-label={t('common.refresh')}
            className="inline-flex size-10 items-center justify-center rounded-xl text-content-tertiary ring-1 ring-border-subtle hover:bg-surface-sunken"
          >
            <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
          </button>
          {(searched || olderWaiting > 0 || !onToday || channel || group || narrowed) && (
            <div className="flex w-full flex-wrap items-center gap-2 text-[11px] font-semibold">
              {searched && (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary-subtle px-2 py-0.5 text-primary-text">
                  <Search className="size-3" />
                  {t('bank.searchAllDays')}
                </span>
              )}
              {olderWaiting > 0 && (
                <button
                  type="button"
                  onClick={() => setShow('open')}
                  className="inline-flex items-center gap-1 rounded-full bg-warning-subtle/70 px-2 py-0.5 text-warning-text"
                >
                  {t('bank.olderWaiting', { count: olderWaiting })}
                </button>
              )}
              {narrowed && (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary-subtle px-2 py-0.5 text-primary-text">
                  {t('bankAmount.narrowed', {
                    shown: shown.filter((line) => stateOf(line) !== 'message').length,
                    all: everything.filter((line) => stateOf(line) !== 'message').length,
                  })}
                </span>
              )}
              {(!onToday || channel || group || narrowed) && (
                <button
                  type="button"
                  onClick={() => {
                    setDays(today());
                    setChannel(null);
                    setGroup(null);
                    setAmount(NO_AMOUNT);
                    setShow('all');
                  }}
                  className="ms-auto inline-flex items-center gap-1 text-content-tertiary hover:text-danger-text"
                >
                  <X className="size-3" />
                  {t('bankTable.backToToday')}
                </button>
              )}
            </div>
          )}
        </div>

        {/* --- The table, from a tablet up --- */}
        {!desk ? (
          <div className="space-y-2 p-3">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Inbox />} title={t('bank.emptyTitle')} description={t('bank.emptyBody')} />
        ) : (
          <>
            {/* --- The log, where a table fits: under way first, then day by day --- */}
            <div className="hidden xl:block">
              <table className="w-full table-fixed border-separate border-spacing-0 text-sm">
                {/* Widths fixed by the column, not by what is in it: the eye finds the same thing in the same place on every row. */}
                <colgroup>
                  <col className="w-11" />
                  <col className="w-[25%]" />
                  <col className="w-[14%]" />
                  <col className="w-[15%]" />
                  <col className="w-[19%]" />
                  <col className="w-[15%]" />
                  <col className="w-44" />
                </colgroup>
                <thead className="sticky top-0 z-20 bg-surface text-[11px] font-medium text-content-tertiary">
                  <tr>
                    <th className="h-10 w-11 border-b border-border-subtle ps-4">
                      <button
                        type="button"
                        onClick={() =>
                          setChecked(allTicked ? new Set() : new Set(tickable.map((line) => keyOf(line))))
                        }
                        aria-label={t('bankTable.tickAll')}
                        disabled={tickable.length === 0}
                        className="inline-flex text-content-tertiary hover:text-primary-text disabled:opacity-30"
                      >
                        {allTicked ? <CheckSquare className="size-4 text-primary-text" /> : <Square className="size-4" />}
                      </button>
                    </th>
                    <th className="border-b border-border-subtle px-3 text-start">{t('bankLog.beneficiary')}</th>
                    <th className="border-b border-border-subtle px-3 text-start">{t('bankTable.bank')}</th>
                    <th className="border-b border-border-subtle px-3 text-start">{t('bankLog.reference')}</th>
                    <th className="border-b border-border-subtle px-3 text-start">{t('bankTable.state')}</th>
                    <th className="border-b border-border-subtle px-3 text-end">{t('bank.amount')}</th>
                    <th className="border-b border-border-subtle pe-4" />
                  </tr>
                </thead>
                {sections.map((section) => (
                  <tbody key={section.key}>
                    <tr>
                      <td colSpan={7} className="sticky top-10 z-10 border-b border-border-subtle bg-surface-sunken/90 px-4 py-2 backdrop-blur">
                        <span className="flex items-center justify-between gap-3">
                          <span className="text-[12px] font-semibold text-content-secondary">
                            {section.key === 'pending' ? (
                          <span className="inline-flex items-center gap-2">
                            <span className="relative flex size-2">
                              <span className="absolute inline-flex size-full animate-ping rounded-full bg-warning/60" />
                              <span className="relative inline-flex size-2 rounded-full bg-warning" />
                            </span>
                            {section.title}
                          </span>
                        ) : (
                          section.title
                        )}
                          </span>
                          <SectionTotal lines={section.lines} />
                        </span>
                      </td>
                    </tr>
                    {section.lines.map((line) => {
                      const key = keyOf(line);
                      const late = lateness(line, now);
                      return (
                        <tr
                          key={key}
                          onClick={() => onOpen(line)}
                          className={cn(
                            'group/row cursor-pointer transition-colors',
                            selectedKey === key ? 'bg-primary-subtle/50' : checked.has(key) ? 'bg-primary-subtle/25' : 'hover:bg-surface-sunken/60',
                          )}
                        >
                          <td
                            className={cn(
                              'border-b border-s-2 border-border-subtle py-3 ps-4',
                              late === 'veryLate' ? 'border-s-danger/70' : late === 'late' ? 'border-s-warning/70' : 'border-s-transparent',
                            )}
                            onClick={(event) => event.stopPropagation()}
                          >
                            {pendingOf(line) && (
                              <button type="button" onClick={() => toggle(line)} aria-label={t('bankTable.tick')} className="inline-flex">
                                {checked.has(key) ? <CheckSquare className="size-4 text-primary-text" /> : <Square className="size-4 text-content-tertiary/70" />}
                              </button>
                            )}
                          </td>
                          {/* The beneficiary: their name, and the account it goes to. */}
                          <td className="border-b border-border-subtle px-3 py-3">
                            <span className="flex min-w-0 items-center gap-3">
                              <BankMark line={line} className="size-9 text-[11px]" />
                              <span className="min-w-0">
                                {line.source === 'message' && !line.name ? (
                                  <span className="line-clamp-2 whitespace-pre-line text-xs text-content-secondary">
                                    {(line.text ?? '').replace(/\n\s*\n+/g, '\n').trim() || '📎'}
                                  </span>
                                ) : (
                                  <CopyCell value={line.name} label={t('bank.name')} className="-ms-1.5 font-semibold text-content">
                                    {line.name}
                                  </CopyCell>
                                )}
                                {line.account && (
                                  <CopyCell value={line.account} label={t('bank.account')} className="-ms-1.5 font-mono text-[12px] tabular-nums text-content-tertiary ltr-content">
                                    {line.account}
                                  </CopyCell>
                                )}
                              </span>
                            </span>
                          </td>
                          {/* The bank, and what kind of transfer. */}
                          <td className="border-b border-border-subtle px-3 py-3">
                            <span className="block truncate font-medium text-content" title={line.channel ?? undefined}>{line.channel ?? '—'}</span>
                            <span className="block truncate text-[11px] text-content-tertiary">{line.kind}</span>
                          </td>
                          {/* Its reference, and when. */}
                          <td className="whitespace-nowrap border-b border-border-subtle px-3 py-3">
                            <span className={cn('block truncate text-[12px] text-content-secondary', /^[A-Z]{2,}-/.test(line.reference) && 'font-mono ltr-content')} title={line.reference}>{line.reference}</span>
                            <span className="block text-[11px] tabular-nums text-content-tertiary">
                              {clockOf(line.at)}
                              {carried(line) && (
                                <span className="ms-1.5 font-medium text-warning-text">
                                  ·{' '}
                                  {t('bankTable.carried', {
                                    day: dayLabel(dayKey(line.at), locale, { today: t('bank.period.today'), yesterday: t('bank.period.yesterday') }),
                                  })}
                                </span>
                              )}
                            </span>
                          </td>
                          {/* Where it stands. */}
                          <td className="border-b border-border-subtle px-3 py-3">
                            {stateChip(line)}
                            <span className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px]">
                              {waitedChip(line)}
                              {(line.forwardedTo?.length ?? 0) > 0 && stateOf(line) !== 'done' && (
                                <span className="line-clamp-1 max-w-full text-primary-text" title={line.forwardedTo!.map((entry) => entry.group).join('، ')}>
                                  → {line.forwardedTo!.map((entry) => entry.group).join('، ')}
                                </span>
                              )}
                              {walletChip(line)}
                              {agentChip(line)}
                              {mergedChip(line)}
                              {line.unsentMessage && stateOf(line) !== 'done' && (
                                <span className="font-medium text-warning-text" title="سُجّلت في النظام ولم تصل رسالتها لمجموعة التحويلات بعد">
                                  ⏳ لم تصل للمجموعة
                                </span>
                              )}
                              {askedOf(line) && stateOf(line) !== 'done' && (
                                <span className="font-medium text-warning-text" title={askedOf(line)!.inquiredBy ?? ''}>
                                  ❓ {clockOf(askedOf(line)!.inquiredAt!)}
                                </span>
                              )}
                            </span>
                          </td>
                          {/* The sum: copied as what is left when sent in part. */}
                          <td className="border-b border-border-subtle px-3 py-3 text-end">
                            {BigInt(line.amount || '0') > 0n ? (
                              <>
                                <CopyCell
                                  value={plainFigure(line.paid ? remainingOf(line.amount, line.paid).toString() : line.amount)}
                                  label={line.paid ? t('bankParts.left') : t('bank.amount')}
                                  className="text-[15px] font-semibold tabular-nums text-content"
                                  fit="whole"
                                >
                                  <Money value={line.amount} currency={line.currency} />
                                </CopyCell>
                                <PartsBar
                                  amount={line.amount}
                                  paid={line.paid}
                                  currency={line.currency}
                                  closed={stateOf(line) === 'done'}
                                  className="ms-auto mt-1 max-w-[9rem]"
                                />
                              </>
                            ) : (
                              <span className="text-content-tertiary">—</span>
                            )}
                          </td>
                          <td className="border-b border-border-subtle py-3 pe-4 ps-2" onClick={(event) => event.stopPropagation()}>
                            <Actions line={line} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
              </table>
            </div>

            {/* --- Narrower: the same log, each transfer a card --- */}
            <div className="xl:hidden">
              {sections.map((section) => (
                <section key={section.key}>
                  <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border-subtle bg-surface-sunken/90 px-4 py-2 backdrop-blur">
                    <span className="text-[12px] font-semibold text-content-secondary">
                      {section.key === 'pending' ? (
                          <span className="inline-flex items-center gap-2">
                            <span className="relative flex size-2">
                              <span className="absolute inline-flex size-full animate-ping rounded-full bg-warning/60" />
                              <span className="relative inline-flex size-2 rounded-full bg-warning" />
                            </span>
                            {section.title}
                          </span>
                        ) : (
                          section.title
                        )}
                    </span>
                    <SectionTotal lines={section.lines} />
                  </div>
                  {/* A phone: one under another. A tablet: two side by side, each a tile. */}
                  <ul className="divide-y divide-border-subtle md:grid md:grid-cols-2 md:gap-3 md:divide-y-0 md:p-3">
                    {section.lines.map((line) => {
                      const key = keyOf(line);
                      const late = lateness(line, now);
                      const amount = BigInt(line.amount || '0');
                      return (
                        <li
                          key={key}
                          onClick={() => onOpen(line)}
                          className={cn(
                            'flex cursor-pointer flex-col border-s-[3px] px-3.5 py-3.5 transition-colors sm:px-4',
                            'md:rounded-2xl md:border md:border-s-[3px] md:border-border-subtle md:bg-surface md:shadow-[var(--shadow-sm)]',
                            late === 'veryLate' ? 'border-s-danger/70 md:border-s-danger/70' : late === 'late' ? 'border-s-warning/70 md:border-s-warning/70' : 'border-s-transparent md:border-s-border-subtle',
                            selectedKey === key ? 'bg-primary-subtle/50 md:bg-primary-subtle/50' : checked.has(key) ? 'bg-primary-subtle/25 md:bg-primary-subtle/25' : 'hover:bg-surface-sunken/60',
                          )}
                        >
                          {/* Who, and how much: the two things read first. */}
                          <div className="flex items-start gap-3">
                            {pendingOf(line) && (
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  toggle(line);
                                }}
                                aria-label={t('bankTable.tick')}
                                className="-m-1.5 mt-1 shrink-0 p-1.5"
                              >
                                {checked.has(key) ? <CheckSquare className="size-[18px] text-primary-text" /> : <Square className="size-[18px] text-content-tertiary/70" />}
                              </button>
                            )}
                            <BankMark line={line} className="size-10 shrink-0 text-[11px]" />
                            <div className="min-w-0 flex-1">
                              <div className="line-clamp-2 text-[15px] font-semibold leading-snug text-content">
                                {line.source === 'message' && !line.name
                                  ? (line.text ?? '').replace(/\s+/g, ' ').trim() || '📎'
                                  : (line.name ?? '—')}
                              </div>
                              <div className="mt-0.5 hidden text-[12px] leading-5 text-content-tertiary sm:block">
                                {line.channel ?? '—'}
                                <span className="mx-1.5" aria-hidden>·</span>
                                <span className="tabular-nums">{clockOf(line.at)}</span>
                                {carried(line) && (
                                  <span className="ms-1.5 font-medium text-warning-text">
                                    ·{' '}
                                    {t('bankTable.carried', {
                                      day: dayLabel(dayKey(line.at), locale, { today: t('bank.period.today'), yesterday: t('bank.period.yesterday') }),
                                    })}
                                  </span>
                                )}
                              </div>
                            </div>
                            {amount > 0n && (
                              <div className="shrink-0 text-end" onClick={(event) => event.stopPropagation()}>
                                <CopyCell
                                  value={plainFigure(line.paid ? remainingOf(line.amount, line.paid).toString() : line.amount)}
                                  label={line.paid ? t('bankParts.left') : t('bank.amount')}
                                  className="-me-1.5 text-[16px] font-bold tabular-nums text-content"
                                  fit="whole"
                                >
                                  <Money value={line.amount} currency={line.currency} />
                                </CopyCell>
                              </div>
                            )}
                          </div>

                          <div className="mt-1.5 text-[12px] leading-5 text-content-tertiary sm:hidden">
                            {line.channel ?? '—'}
                            <span className="mx-1.5" aria-hidden>·</span>
                            <span className="tabular-nums">{clockOf(line.at)}</span>
                            {carried(line) && (
                              <span className="ms-1.5 font-medium text-warning-text">
                                ·{' '}
                                {t('bankTable.carried', {
                                  day: dayLabel(dayKey(line.at), locale, { today: t('bank.period.today'), yesterday: t('bank.period.yesterday') }),
                                })}
                              </span>
                            )}
                          </div>

                          {/* The account on a line of its own: an IBAN is long, and copied whole. */}
                          {line.account && (
                            <div className="mt-2.5 rounded-lg bg-surface-sunken/70 px-2.5 py-1.5" onClick={(event) => event.stopPropagation()}>
                              <CopyCell value={line.account} label={t('bank.account')} className="-ms-1.5 w-full font-mono text-[12.5px] tabular-nums text-content-secondary ltr-content" fit="wrap">
                                {line.account}
                              </CopyCell>
                            </div>
                          )}

                          {line.paid && (
                            <PartsBar
                              amount={line.amount}
                              paid={line.paid}
                              currency={line.currency}
                              closed={stateOf(line) === 'done'}
                              className="mt-2.5"
                            />
                          )}

                          {/* Where it stands, and what is done with it. */}
                          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-2 pt-3">
                            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                              {stateChip(line)}
                              {waitedChip(line)}
                              {(line.forwardedTo?.length ?? 0) > 0 && stateOf(line) !== 'done' && (
                                <span className="line-clamp-1 max-w-[12rem] text-primary-text">→ {line.forwardedTo!.map((entry) => entry.group).join('، ')}</span>
                              )}
                              {walletChip(line)}
                              {agentChip(line)}
                              {mergedChip(line)}
                              {line.unsentMessage && stateOf(line) !== 'done' && (
                                <span className="font-medium text-warning-text">⏳ لم تصل للمجموعة</span>
                              )}
                              {askedOf(line) && stateOf(line) !== 'done' && (
                                <span className="font-medium text-warning-text">❓ {clockOf(askedOf(line)!.inquiredAt!)}</span>
                              )}
                            </span>
                            <span className="ms-auto shrink-0" onClick={(event) => event.stopPropagation()}>
                              <Actions line={line} />
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          </>
        )}
      </Card>

      {/* --- Several ticked: copied, or sent, together --- */}
      {ticked.length > 0 && (
        <div className="sticky bottom-3 z-20 mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-2xl bg-content px-3 py-2 text-sm text-surface shadow-[var(--shadow-lg)]">
          <span className="font-bold">{t('bankTable.ticked', { count: ticked.length })}</span>
          <Button size="sm" variant="secondary" icon={<Copy />} onClick={copyTicked}>
            {t('bankTable.copyTicked')}
          </Button>
          {mergeable && (
            <Button size="sm" variant="secondary" icon={<Link2 />} onClick={openMerge}>
              {t('bankMerge.merge')}
            </Button>
          )}
          <Button size="sm" variant="primary" icon={<CheckCircle2 />} onClick={() => setConfirming(true)}>
            {t('bankTable.sendTicked')}
          </Button>
          <button
            type="button"
            onClick={() => setChecked(new Set())}
            aria-label={t('common.cancel')}
            className="inline-flex size-8 items-center justify-center rounded-full hover:bg-surface/10"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      {/* Asking after a forwarded transfer: the words are the person's own. */}
      <Dialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        size="sm"
        title={t('bankAsk.title')}
        description={
          asking
            ? `${asking.line.name ?? asking.line.account ?? ''} · ${(asking.line.forwardedTo ?? []).map((entry) => entry.group).join('، ')}`
            : undefined
        }
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setAsking(null)} disabled={inquiring !== null}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={inquiring !== null}
              disabled={!asking?.text.trim()}
              onClick={() => void sendInquiry()}
            >
              {t('bankAsk.send')}
            </Button>
          </div>
        }
      >
        {asking && (
          <div className="space-y-2.5">
            <textarea
              autoFocus
              rows={3}
              maxLength={1000}
              value={asking.text}
              onChange={(event) => setAsking({ ...asking, text: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void sendInquiry();
              }}
              className="w-full resize-none rounded-xl bg-surface-sunken p-3 text-sm text-content outline-none ring-1 ring-border-subtle focus:ring-2 focus:ring-primary/50"
            />
            <div className="flex flex-wrap gap-1.5">
              {(['q1', 'q2', 'q3', 'q4'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setAsking({ ...asking, text: t(`bankAsk.ready.${key}`) })}
                  className="rounded-full bg-surface-sunken px-2.5 py-1 text-[12px] font-medium text-content-secondary ring-1 ring-border-subtle transition-colors hover:bg-primary-subtle hover:text-primary-text"
                >
                  {t(`bankAsk.ready.${key}`)}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-content-tertiary">{t('bankAsk.sendHint')}</p>
          </div>
        )}
      </Dialog>

      {/* Merged into one: where the one transfer goes, and what it carries. */}
      <Dialog
        open={merging !== null}
        onClose={() => setMerging(null)}
        size="sm"
        title={t('bankMerge.title', { count: ticked.length })}
        description={t('bankMerge.hint')}
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setMerging(null)} disabled={mergeBusy}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<Link2 />}
              loading={mergeBusy}
              disabled={!merging?.account.trim()}
              onClick={() => void mergeTicked()}
            >
              {t('bankMerge.send')}
            </Button>
          </div>
        }
      >
        {merging && (
          <div className="space-y-3">
            <ul className="divide-y divide-border-subtle rounded-xl bg-surface-sunken px-3 text-sm ring-1 ring-border-subtle">
              {ticked.map((line) => (
                <li key={keyOf(line)} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-content">{line.name || line.account || line.reference}</span>
                    <span className="block truncate text-[11px] text-content-tertiary">
                      {line.reference}
                      {line.account && (
                        <>
                          {' · '}
                          <span dir="ltr" className="ltr-content">
                            {line.account}
                          </span>
                        </>
                      )}
                    </span>
                  </span>
                  <Money value={line.amount} currency={line.currency} className="shrink-0 tabular-nums" />
                </li>
              ))}
              <li className="flex items-center justify-between gap-3 py-2 font-bold text-content">
                <span>{t('bankMerge.total')}</span>
                <Money value={mergeTotal.toString()} currency={ticked[0]?.currency ?? ''} className="tabular-nums" />
              </li>
            </ul>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Field label={t('bank.account')} required>
                {(props) => (
                  <Input
                    {...props}
                    dir="ltr"
                    value={merging.account}
                    onChange={(event) => setMerging({ ...merging, account: event.target.value })}
                  />
                )}
              </Field>
              <Field label={t('bank.name')}>
                {(props) => (
                  <Input {...props} value={merging.name} onChange={(event) => setMerging({ ...merging, name: event.target.value })} />
                )}
              </Field>
              <Field label={t('bankFeed.channel')}>
                {(props) => (
                  <Input
                    {...props}
                    list="bank-merge-channels"
                    value={merging.channel}
                    onChange={(event) => setMerging({ ...merging, channel: event.target.value })}
                  />
                )}
              </Field>
              <datalist id="bank-merge-channels">
                {[...new Set(ticked.map((line) => line.channel).filter((entry): entry is string => Boolean(entry)))].map((entry) => (
                  <option key={entry} value={entry} />
                ))}
              </datalist>
            </div>
            <p className="text-[11px] text-content-tertiary">{t('bankMerge.sendHint')}</p>
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void sendTicked()}
        title={t('bankTable.sendTickedTitle', { count: ticked.length })}
        message={t('bankTable.sendTickedHint')}
        confirmLabel={t('bankTable.sendTicked')}
        cancelLabel={t('common.cancel')}
        loading={sending}
      />
    </div>
  );
}
