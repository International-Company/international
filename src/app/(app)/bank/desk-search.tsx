'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUpLeft, Clock, CornerDownLeft, History, Loader2, Search, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { matchSpan, plain, typedDigits, wordsMatch } from '@/lib/arabic-search';
import { cn } from '@/ui/utils';
import { keyOf, plainFigure, stateOf, type Desk, type Line } from './desk-types';

const RECENT_KEY = 'ifms.bank.recentSearches';
const UNIT: Record<string, string> = { ILS: '₪', USD: '$', JOD: 'JD', EUR: '€', USDT: 'USDT' };
const STATE_TONE = {
  waiting: 'bg-warning-subtle text-warning-text',
  forwarded: 'bg-primary-subtle text-primary-text',
  done: 'bg-success-subtle text-success-text',
  reversed: 'bg-danger-subtle text-danger-text',
  message: 'bg-surface-sunken text-content-secondary',
} as const;

const readRecent = (): string[] => {
  try {
    return JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
};
const keepRecent = (term: string) => {
  try {
    const next = [term, ...readRecent().filter((entry) => entry !== term)].slice(0, 6);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not kept: the search still runs.
  }
};

/** Whether a transfer answers what was typed: its digits, or the words of any name or number on it. */
export function lineMatches(line: Line, query: string): boolean {
  const digits = typedDigits(query);
  if (digits) {
    if ([line.account, line.phone, line.reference, plainFigure(line.amount)].some((value) => (value ?? '').replace(/\D/g, '').includes(digits))) {
      return true;
    }
    return digits.length >= 2 && plain(line.reference).includes(digits);
  }
  return wordsMatch([line.name, line.reference, line.channel, line.by, line.origin?.name, line.text?.slice(0, 300)].filter(Boolean).join(' '), query);
}

/** The words of a value with what was typed marked in them. */
function Marked({ text, query, className }: { text: string; query: string; className?: string }) {
  const span = matchSpan(text, query);
  if (!span) return <span className={className}>{text}</span>;
  return (
    <span className={className}>
      {text.slice(0, span[0])}
      <mark className="rounded-sm bg-yellow-200/80 px-0.5 text-inherit dark:bg-yellow-400/30">{text.slice(span[0], span[1])}</mark>
      {text.slice(span[1])}
    </span>
  );
}

/**
 * The bank desk's search, as people expect a search to be: results under the
 * box while typing — the transfers on the screen at once, then the ones of
 * earlier days as the server finds them — the match marked, moved through with
 * the arrows, opened with Enter. The list below is left as it is until asked
 * to show everything found.
 */
export function DeskSearch({
  lines,
  applied,
  onApply,
  onOpen,
}: {
  /** What the desk shows now: looked through at once, as each letter is typed. */
  lines: Line[];
  /** What the list below is filtered by. */
  applied: string;
  onApply: (term: string) => void;
  onOpen: (line: Line) => void;
}) {
  const { t, locale } = useLocale();
  const [text, setText] = useState(applied);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState<string[]>([]);
  const [far, setFar] = useState<Line[] | null>(null);
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** What the server found, by what was typed: asking again is instant. */
  const cache = useRef(new Map<string, Line[]>());
  const asked = useRef(0);

  useEffect(() => setText(applied), [applied]);

  // Closed by a press anywhere else.
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => box.current && !box.current.contains(event.target as Node) && setOpen(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const term = text.trim();
  // What the screen already holds: at once.
  const near = useMemo(() => {
    if (term.length < 1) return [];
    const found = lines.filter((line) => lineMatches(line, term));
    const open = (line: Line) => stateOf(line) === 'waiting' || stateOf(line) === 'forwarded';
    return found.sort((a, b) => Number(open(b)) - Number(open(a)) || b.at.localeCompare(a.at)).slice(0, 6);
  }, [lines, term]);

  // Every day, from the server: a moment after the typing stops, the last answer kept.
  useEffect(() => {
    if (term.length < 2) {
      setFar(null);
      setAsking(false);
      return;
    }
    const key = plain(term);
    const had = cache.current.get(key);
    if (had) {
      setFar(had);
      setAsking(false);
      return;
    }
    setAsking(true);
    const mine = ++asked.current;
    const timer = setTimeout(() => {
      api
        .get<Desk>(`/api/bank?${new URLSearchParams({ q: term }).toString()}`)
        .then((desk) => {
          const found = (desk.range ?? [...desk.waiting, ...desk.sent]).slice().sort((a, b) => b.at.localeCompare(a.at));
          cache.current.set(key, found);
          if (mine === asked.current) setFar(found);
        })
        .catch(() => mine === asked.current && setFar([]))
        .finally(() => mine === asked.current && setAsking(false));
    }, 200);
    return () => clearTimeout(timer);
  }, [term]);

  const shown = new Set(near.map(keyOf));
  const earlier = (far ?? []).filter((line) => !shown.has(keyOf(line))).slice(0, 8);
  const results = [...near, ...earlier];

  useEffect(() => setActive(-1), [term]);

  const choose = useCallback(
    (line: Line) => {
      if (term) keepRecent(term);
      setOpen(false);
      input.current?.blur();
      onOpen(line);
    },
    [term, onOpen],
  );
  const applyAll = (value = term) => {
    if (value) keepRecent(value);
    setOpen(false);
    onApply(value);
  };

  const onKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(index + 1, results.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (active >= 0 && results[active]) choose(results[active]!);
      else applyAll();
    } else if (event.key === 'Escape') {
      setOpen(false);
      input.current?.blur();
    }
  };

  const when = (iso: string) => {
    const date = new Date(iso);
    const tag = locale === 'ar' ? 'ar-u-nu-latn' : 'en-GB';
    const sameDay = date.toDateString() === new Date().toDateString();
    return sameDay
      ? date.toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit' })
      : date.toLocaleDateString(tag, { day: 'numeric', month: 'short' });
  };

  const row = (line: Line, index: number): ReactNode => {
    const state = stateOf(line);
    const name = line.name?.trim() || line.origin?.name || '—';
    return (
      <li key={keyOf(line)}>
        <button
          type="button"
          onMouseEnter={() => setActive(index)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => choose(line)}
          className={cn('flex w-full items-center gap-3 px-3 py-2 text-start transition', active === index ? 'bg-primary-subtle/70' : 'hover:bg-surface-sunken')}
        >
          <span className={cn('grid size-9 shrink-0 place-items-center rounded-full text-sm font-black', STATE_TONE[state])}>
            {name.trim().charAt(0) || '؟'}
          </span>
          <span className="min-w-0 flex-1">
            <Marked text={name} query={term} className="block truncate text-sm font-bold" />
            <span className="flex items-center gap-1.5 text-xs text-content-secondary">
              {line.account && <Marked text={line.account} query={term} className="truncate font-mono" />}
              {line.channel && <span className="shrink-0 text-content-tertiary">· {line.channel}</span>}
            </span>
          </span>
          <span className="shrink-0 text-end">
            <span className="block text-sm font-black tabular-nums" dir="ltr">
              {Number(plainFigure(line.amount)).toLocaleString('en-US')} {UNIT[line.currency] ?? line.currency}
            </span>
            <span className="flex items-center justify-end gap-1.5 text-[11px]">
              <span className={cn('rounded px-1 font-semibold', STATE_TONE[state])}>{t(`bankDesk.state.${state}` as never)}</span>
              <span className="tabular-nums text-content-tertiary">{when(line.at)}</span>
            </span>
          </span>
        </button>
      </li>
    );
  };

  return (
    <div ref={box} className="relative w-full min-w-0 sm:w-auto sm:min-w-[16rem] sm:flex-1">
      <label
        className={cn(
          'flex h-10 w-full items-center gap-2 rounded-xl bg-surface-sunken px-3 ring-1 transition',
          open ? 'bg-surface ring-2 ring-primary/50 shadow-sm' : 'ring-border-subtle',
        )}
      >
        <Search className="size-4 shrink-0 text-content-tertiary" />
        <input
          ref={input}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            setRecent(readRecent());
            setOpen(true);
          }}
          onKeyDown={onKey}
          placeholder={t('bankTable.search')}
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-content-tertiary"
        />
        {asking && <Loader2 className="size-4 shrink-0 animate-spin text-content-tertiary" />}
        {text && (
          <button
            type="button"
            onClick={() => {
              setText('');
              if (applied) onApply('');
              input.current?.focus();
            }}
            aria-label={t('common.clear')}
            className="grid size-6 place-items-center rounded-full hover:bg-surface-sunken"
          >
            <X className="size-4 text-content-tertiary" />
          </button>
        )}
      </label>

      {open && (
        <div className="animate-in absolute inset-x-0 top-12 z-40 max-h-[70vh] overflow-y-auto rounded-2xl bg-surface shadow-2xl ring-1 ring-border-subtle sm:min-w-[26rem]">
          {!term ? (
            recent.length > 0 ? (
              <div className="p-2">
                <p className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold text-content-tertiary">
                  <History className="size-3.5" />
                  {t('bankSearch.recent')}
                </p>
                <ul>
                  {recent.map((entry) => (
                    <li key={entry}>
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => setText(entry)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm hover:bg-surface-sunken"
                      >
                        <Clock className="size-4 text-content-tertiary" />
                        <span className="flex-1 truncate">{entry}</span>
                        <ArrowUpLeft className="size-4 text-content-tertiary" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="p-4 text-center text-xs text-content-tertiary">{t('bankSearch.hint')}</p>
            )
          ) : (
            <>
              {near.length > 0 && (
                <>
                  <p className="px-3 pt-2.5 pb-1 text-[11px] font-bold text-content-tertiary">{t('bankSearch.onScreen')}</p>
                  <ul>{near.map((line, index) => row(line, index))}</ul>
                </>
              )}
              {earlier.length > 0 && (
                <>
                  <p className="border-t border-border-subtle px-3 pt-2.5 pb-1 text-[11px] font-bold text-content-tertiary">{t('bankSearch.earlier')}</p>
                  <ul>{earlier.map((line, index) => row(line, near.length + index))}</ul>
                </>
              )}
              {results.length === 0 && (
                <p className="p-4 text-center text-sm text-content-secondary">{asking ? t('bankSearch.looking') : t('bankSearch.none')}</p>
              )}
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => applyAll()}
                className="flex w-full items-center justify-between gap-2 border-t border-border-subtle px-3 py-2.5 text-sm font-semibold text-primary-text hover:bg-surface-sunken"
              >
                <span className="flex items-center gap-1.5">
                  <Search className="size-4" />
                  {t('bankSearch.showAll', { term })}
                </span>
                <kbd className="flex items-center gap-1 rounded border border-border-subtle px-1.5 text-[10px] text-content-tertiary">
                  <CornerDownLeft className="size-3" />
                  Enter
                </kbd>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
