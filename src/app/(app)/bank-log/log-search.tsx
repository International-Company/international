'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpLeft, Clock, CornerDownLeft, FileImage, History, Loader2, Search, X } from 'lucide-react';
import { formatAmount } from '@/i18n/format';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { plain } from '@/lib/arabic-search';
import { Marked } from '@/ui/marked';
import { cn } from '@/ui/utils';
import { codeFor, itemFits, itemKey, marksFor, OFFICE_ZONE, type Item } from './types';

const RECENT_KEY = 'ifms.bankLog.recentSearches';
const readRecent = (): string[] => {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((entry) => typeof entry === 'string') : [];
  } catch {
    return [];
  }
};
const writeRecent = (terms: string[]) => {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(terms));
  } catch {
    // Not kept: the search still runs.
  }
};

const NEAR = 5;
const FAR = 10;
/** A found answer is shown again for this long: after it, a transfer sent meanwhile would be missing. */
const FRESH_MS = 30_000;

/**
 * The bank log's search, as the bank desk's: results under the box while
 * typing — the transfers on the screen at once, then those of every day as the
 * server finds them — moved through with the arrows and opened with Enter. The
 * list below is left as it is until asked to show everything found.
 */
export function LogSearch({
  items,
  applied,
  onApply,
  onOpen,
}: {
  /** What the list shows now: looked through at once, as each letter is typed. */
  items: Item[];
  /** What the list below is filtered by. */
  applied: string;
  onApply: (term: string) => void;
  onOpen: (item: Item) => void;
}) {
  const { t, locale } = useLocale();
  const [text, setText] = useState(applied);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState<string[]>([]);
  const [far, setFar] = useState<{ key: string; items: Item[] } | null>(null);
  const [state, setState] = useState<'idle' | 'asking' | 'failed'>('idle');
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const cache = useRef(new Map<string, { at: number; items: Item[] }>());

  useEffect(() => setText(applied), [applied]);

  // Closed by a press anywhere else.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const term = text.trim();
  const key = plain(term);

  // Every day, from the server: a moment after the typing stops.
  useEffect(() => {
    // Only for what is being typed: a list already filtered by it has asked for itself.
    if (!open || key.length < 2) {
      setState('idle');
      return;
    }
    const had = cache.current.get(key);
    if (had && Date.now() - had.at < FRESH_MS) {
      setFar({ key, items: had.items });
      setState('idle');
      return;
    }
    setState('asking');
    let current = true;
    const timer = setTimeout(() => {
      api
        .get<{ items: Item[] }>(`/api/bank-log?${new URLSearchParams({ q: term, take: String(NEAR + FAR) })}`)
        .then((found) => {
          if (cache.current.size > 100) cache.current.clear();
          cache.current.set(key, { at: Date.now(), items: found.items });
          if (!current) return;
          setFar({ key, items: found.items });
          setState('idle');
        })
        // Said, and never shown as "no results": a customer would be told their transfer did not go.
        .catch(() => current && setState('failed'));
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, term, open]);

  const results = useMemo(() => {
    if (!term) return { near: [], earlier: [] };
    const near = items.filter((item) => itemFits(item, term)).slice(0, NEAR);
    const shown = new Set(near.map(itemKey));
    // The answer to the letters before is kept while the next is on its way, as far as it still fits.
    const found = !far ? [] : far.key === key ? far.items : far.items.filter((item) => itemFits(item, term));
    return { near, earlier: key.length < 2 ? [] : found.filter((item) => !shown.has(itemKey(item))).slice(0, FAR) };
  }, [items, far, term, key]);
  const all = [...results.near, ...results.earlier];
  const marks = useMemo(() => marksFor(term), [term]);

  useEffect(() => setActive(-1), [term]);
  useEffect(() => {
    if (active >= 0) box.current?.querySelector(`[data-result="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const remember = () => {
    if (term.length < 2 || all.length === 0) return;
    writeRecent([term, ...readRecent().filter((entry) => entry !== term)].slice(0, 6));
  };
  const choose = (item: Item) => {
    remember();
    setOpen(false);
    input.current?.blur();
    onOpen(item);
  };
  const applyAll = () => {
    remember();
    setOpen(false);
    input.current?.blur();
    onApply(term);
  };

  const onKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(index + 1, all.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const chosen = open && active >= 0 ? all[active] : undefined;
      if (chosen) choose(chosen);
      else applyAll();
    } else if (event.key === 'Escape') {
      setOpen(false);
      input.current?.blur();
    }
  };

  const when = (iso: string) => {
    const date = new Date(iso);
    const now = new Date();
    const tag = locale === 'ar' ? 'ar-u-nu-latn' : 'en-GB';
    const dayOf = (value: Date) => value.toLocaleDateString('en-CA', { timeZone: OFFICE_ZONE });
    if (dayOf(date) === dayOf(now)) return date.toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: OFFICE_ZONE });
    return date.toLocaleDateString(tag, {
      day: 'numeric',
      month: 'short',
      timeZone: OFFICE_ZONE,
      ...(dayOf(date).slice(0, 4) === dayOf(now).slice(0, 4) ? {} : { year: 'numeric' }),
    });
  };

  const row = (item: Item, index: number) => {
    const mark = marks(item);
    const code = codeFor(item, term);
    return (
      <li key={itemKey(item)} role="option" aria-selected={active === index} id={`log-result-${index}`} data-result={index}>
        <button
          type="button"
          tabIndex={-1}
          onMouseMove={() => setActive(index)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => choose(item)}
          className={cn('flex w-full items-center gap-3 px-3 py-2.5 text-start transition', active === index ? 'bg-primary-subtle/70' : 'hover:bg-surface-sunken')}
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-success-subtle text-sm font-black text-success-text">
            {item.name?.trim().charAt(0) || '؟'}
          </span>
          <span className="min-w-0 flex-1">
            <Marked text={item.name?.trim() || '—'} query={mark.name} className="block truncate text-sm font-bold text-content" />
            <span className="flex items-center gap-1.5 text-xs text-content-secondary">
              {/* Found by the number on its receipt: that number, not the account. */}
              {code && <span className="shrink-0">{t('inquiryBank.code')}</span>}
              {(code ?? item.account) && (
                <span dir="ltr" className="truncate tabular-nums">
                  <Marked text={(code ?? item.account)!} query={mark.account || (code ? mark.name : '')} />
                </span>
              )}
              {item.bank && <span className="shrink-0 text-content-tertiary">· {item.bank}</span>}
            </span>
          </span>
          <span className="shrink-0 text-end">
            <span dir="ltr" className="block text-sm font-black tabular-nums text-content">
              <Marked text={formatAmount(item.amount, locale)} query={mark.amount} /> {item.currency}
            </span>
            <span className="flex items-center justify-end gap-1 text-[11px] text-content-tertiary">
              {item.receipts.length > 0 && <FileImage className="size-3.5" aria-label={t('inquiryBank.receipt')} />}
              <span className="tabular-nums">{when(item.at)}</span>
            </span>
          </span>
        </button>
      </li>
    );
  };

  const heading = 'px-3 pb-1 pt-2.5 text-[11px] font-bold text-content-tertiary';

  return (
    <div ref={box} className="relative min-w-0 flex-1">
      <label
        className={cn(
          'flex h-11 w-full items-center gap-2 rounded-xl px-3 ring-1 transition',
          open ? 'bg-surface shadow-sm ring-2 ring-primary/50' : 'bg-surface-sunken ring-border-subtle',
        )}
      >
        <span className="sr-only">{t('inquiryBank.search')}</span>
        {state === 'asking' ? (
          <Loader2 className="size-4 shrink-0 animate-spin text-content-tertiary" />
        ) : (
          <Search className="size-4 shrink-0 text-content-tertiary" />
        )}
        <input
          ref={input}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setOpen(true);
            // Emptied by hand, the days' list is back.
            if (!event.target.value.trim() && applied) onApply('');
          }}
          onFocus={() => {
            setRecent(readRecent());
            setOpen(true);
          }}
          onKeyDown={onKey}
          maxLength={80}
          enterKeyHint="search"
          autoComplete="off"
          placeholder={t('inquiryBank.search')}
          role="combobox"
          aria-expanded={open}
          aria-controls="log-results"
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `log-result-${active}` : undefined}
          className="min-w-0 flex-1 bg-transparent text-base text-content outline-none placeholder:text-content-tertiary sm:text-sm"
        />
        {text && (
          <button
            type="button"
            aria-label={t('inquiryBank.clear')}
            onClick={() => {
              setText('');
              if (applied) onApply('');
              input.current?.focus();
            }}
            className="grid size-8 shrink-0 place-items-center rounded-full text-content-tertiary hover:bg-surface-sunken hover:text-content"
          >
            <X className="size-4" />
          </button>
        )}
      </label>

      {open && (
        <div className="animate-in absolute inset-x-0 top-[3.25rem] z-40 max-h-[65vh] overflow-y-auto overscroll-contain rounded-2xl bg-surface shadow-2xl ring-1 ring-border-subtle">
          {!term ? (
            recent.length > 0 ? (
              <div className="p-2">
                <p className="flex items-center justify-between px-2 py-1 text-[11px] font-bold text-content-tertiary">
                  <span className="flex items-center gap-1.5">
                    <History className="size-3.5" />
                    {t('inquiryBank.recent')}
                  </span>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      writeRecent([]);
                      setRecent([]);
                    }}
                    className="min-h-8 px-2 hover:text-content"
                  >
                    {t('inquiryBank.forget')}
                  </button>
                </p>
                <ul>
                  {recent.map((entry) => (
                    <li key={entry}>
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => setText(entry)}
                        className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 text-start text-sm text-content hover:bg-surface-sunken"
                      >
                        <Clock className="size-4 shrink-0 text-content-tertiary" />
                        <span className="flex-1 truncate">{entry}</span>
                        <ArrowUpLeft className="size-4 shrink-0 text-content-tertiary" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="p-4 text-center text-xs text-content-tertiary">{t('inquiryBank.searchHint')}</p>
            )
          ) : (
            <>
              <div id="log-results" role="listbox" aria-label={t('inquiryBank.search')}>
                {results.near.length > 0 && (
                  <>
                    <p className={heading}>{t('inquiryBank.onScreen')}</p>
                    <ul role="presentation">{results.near.map((item, index) => row(item, index))}</ul>
                  </>
                )}
                {results.earlier.length > 0 && (
                  <>
                    <p className={cn(heading, results.near.length > 0 && 'border-t border-border-subtle')}>{t('inquiryBank.everywhere')}</p>
                    <ul role="presentation">{results.earlier.map((item, index) => row(item, results.near.length + index))}</ul>
                  </>
                )}
              </div>
              {state === 'failed' ? (
                <p className="p-4 text-center text-sm text-danger-text">{t('inquiryBank.searchFailed')}</p>
              ) : (
                all.length === 0 && (
                  <p className="p-4 text-center text-sm text-content-secondary">
                    {state === 'asking' || (key.length >= 2 && far?.key !== key)
                      ? t('inquiryBank.looking')
                      : key.length < 2
                        ? t('inquiryBank.searchHint')
                        : t('inquiryBank.notFound')}
                  </p>
                )
              )}
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={applyAll}
                className="sticky bottom-0 flex min-h-11 w-full items-center justify-between gap-2 border-t border-border-subtle bg-surface px-3 text-sm font-semibold text-primary-text hover:bg-surface-sunken"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Search className="size-4 shrink-0" />
                  <span className="truncate">{t('inquiryBank.showAll', { term })}</span>
                </span>
                <kbd className="hidden shrink-0 items-center gap-1 rounded border border-border-subtle px-1.5 text-[10px] text-content-tertiary sm:flex">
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
