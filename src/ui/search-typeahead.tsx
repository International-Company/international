'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUpLeft, Clock, CornerDownLeft, History, Loader2, Search, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { plain } from '@/lib/arabic-search';
import { cn } from '@/ui/utils';

/**
 * A search box as people expect one: results open under it while typing — the
 * records already on the screen at once, then those the server finds, kept for
 * the same search again — moved through with the arrows, opened with Enter,
 * closed with Esc, recent searches on an empty box. The list on the page is
 * filtered only when asked to show everything found, so it does not reload or
 * jump while the words are typed.
 */
export function SearchTypeahead<T>({
  applied,
  onApply,
  onOpen,
  placeholder,
  recentKey,
  keyOf,
  render,
  local,
  remote,
  className,
  boxClassName,
}: {
  /** What the page's list is filtered by. */
  applied: string;
  onApply: (term: string) => void;
  /** A result chosen: opened. Without it, choosing one filters the list by what was typed. */
  onOpen?: (item: T) => void;
  placeholder: string;
  /** Where this box keeps its recent searches. */
  recentKey: string;
  keyOf: (item: T) => string;
  /** One result's row, with what was typed to mark in it. */
  render: (item: T, term: string) => ReactNode;
  /** The records on the screen: looked through at once, as each letter is typed. */
  local?: { items: T[]; match: (item: T, term: string) => boolean; label: string; limit?: number };
  /** Every record, from the server: asked a moment after the typing stops. */
  remote?: { fetch: (term: string) => Promise<T[]>; label: string; limit?: number; min?: number };
  className?: string;
  /** The box itself, where the page around it calls for another look. */
  boxClassName?: string;
}) {
  const { t } = useLocale();
  const [text, setText] = useState(applied);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState<string[]>([]);
  const [far, setFar] = useState<T[] | null>(null);
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const cache = useRef(new Map<string, T[]>());
  const asked = useRef(0);
  const fetchRef = useRef(remote?.fetch);
  fetchRef.current = remote?.fetch;

  const readRecent = useCallback((): string[] => {
    try {
      return JSON.parse(window.localStorage.getItem(recentKey) ?? '[]') as string[];
    } catch {
      return [];
    }
  }, [recentKey]);
  const keepRecent = (term: string) => {
    try {
      window.localStorage.setItem(recentKey, JSON.stringify([term, ...readRecent().filter((entry) => entry !== term)].slice(0, 6)));
    } catch {
      // Not kept: the search still runs.
    }
  };

  useEffect(() => setText(applied), [applied]);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => box.current && !box.current.contains(event.target as Node) && setOpen(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const term = text.trim();
  const near = useMemo(
    () => (local && term ? local.items.filter((item) => local.match(item, term)).slice(0, local.limit ?? 6) : []),
    [local, term],
  );

  const min = remote?.min ?? 2;
  useEffect(() => {
    if (!fetchRef.current || term.length < min) {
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
      fetchRef.current!(term)
        .then((found) => {
          cache.current.set(key, found);
          if (mine === asked.current) setFar(found);
        })
        .catch(() => mine === asked.current && setFar([]))
        .finally(() => mine === asked.current && setAsking(false));
    }, 200);
    return () => clearTimeout(timer);
  }, [term, min]);

  const shown = new Set(near.map(keyOf));
  const earlier = (far ?? []).filter((item) => !shown.has(keyOf(item))).slice(0, remote?.limit ?? 8);
  const results = [...near, ...earlier];
  useEffect(() => setActive(-1), [term]);

  const applyAll = (value = term) => {
    if (value) keepRecent(value);
    setOpen(false);
    onApply(value);
  };
  const choose = (item: T) => {
    if (!onOpen) return applyAll();
    if (term) keepRecent(term);
    setOpen(false);
    input.current?.blur();
    onOpen(item);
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

  const row = (item: T, index: number) => (
    <li key={keyOf(item)}>
      <button
        type="button"
        onMouseEnter={() => setActive(index)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => choose(item)}
        className={cn('flex w-full items-center gap-3 px-3 py-2 text-start transition', active === index ? 'bg-primary-subtle/70' : 'hover:bg-surface-sunken')}
      >
        {render(item, term)}
      </button>
    </li>
  );

  return (
    <div ref={box} className={cn('relative w-full min-w-0', className)}>
      <label
        className={cn(
          'flex h-10 w-full items-center gap-2 rounded-xl bg-surface-sunken px-3 ring-1 transition',
          open ? 'bg-surface ring-2 ring-primary/50 shadow-sm' : 'ring-border-subtle',
          boxClassName,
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
          placeholder={placeholder}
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
        <div className="animate-in absolute inset-x-0 top-12 z-40 max-h-[70vh] overflow-y-auto rounded-2xl bg-surface shadow-2xl ring-1 ring-border-subtle sm:min-w-[24rem]">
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
              <p className="p-4 text-center text-xs text-content-tertiary">{t('typeahead.hint')}</p>
            )
          ) : (
            <>
              {near.length > 0 && local && (
                <>
                  <p className="px-3 pt-2.5 pb-1 text-[11px] font-bold text-content-tertiary">{local.label}</p>
                  <ul>{near.map((item, index) => row(item, index))}</ul>
                </>
              )}
              {earlier.length > 0 && remote && (
                <>
                  <p className={cn('px-3 pt-2.5 pb-1 text-[11px] font-bold text-content-tertiary', near.length > 0 && 'border-t border-border-subtle')}>
                    {remote.label}
                  </p>
                  <ul>{earlier.map((item, index) => row(item, near.length + index))}</ul>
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
