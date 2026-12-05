'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { Money } from '@/ui/display';
import { cn } from '@/ui/utils';

interface Done {
  id: string;
  at: string;
  group: string;
  kind: 'deal' | 'request' | 'tiktok';
  amount: string | null;
  currency: string | null;
  account: string | null;
  name: string | null;
  reference: string | null;
  how: 'receipt' | 'like';
  who: string | null;
}

/** How often the desk is asked, on whatever page. */
const POLL_MS = 10_000;
/** What this browser has already shown, so a reload does not show it again. */
const SEEN_KEY = 'ifms.groupDone.seen';
/** Older than this when the page first opens: missed, not just done — not shown. */
const FRESH_MS = 10 * 60_000;
/** A card goes by itself after this long; the desk's list keeps the transfer. */
const STAY_MS = 3 * 60_000;
const MAX_SHOWN = 3;

/** One soft note: done, not money in. Silent where the browser will not play it. */
function chime() {
  try {
    const Context =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return;
    const context = new Context();
    const tone = context.createOscillator();
    const level = context.createGain();
    tone.type = 'sine';
    tone.frequency.value = 880;
    level.gain.setValueAtTime(0.11, context.currentTime);
    level.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.45);
    tone.connect(level).connect(context.destination);
    tone.start();
    tone.stop(context.currentTime + 0.45);
    tone.onended = () => void context.close();
  } catch {
    // Sound is a nicety; the card shows it regardless.
  }
}

const readSeen = (): Set<string> => {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
};
const keepSeen = (seen: Set<string>) => {
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-300)));
  } catch {
    // Blocked storage: this tab still remembers.
  }
};

const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * A transfer passed on to a group and carried out there, told the moment the
 * group answers it — a card on any page: the group, the sum, the account and
 * whom it went to, and whether a receipt or a 👍 closed it.
 */
export function GroupDoneAlert({ enabled }: { enabled: boolean }) {
  const { t } = useLocale();
  const router = useRouter();
  const [cards, setCards] = useState<(Done & { shownAt: number })[]>([]);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let busy = false;
    const read = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const response = await fetch('/api/bank/group-done', { cache: 'no-store' });
        if (!response.ok || stopped) return;
        const body = (await response.json()) as { data?: Done[] } | Done[];
        const rows = (Array.isArray(body) ? body : body.data) ?? [];
        const first = seen.current === null;
        seen.current ??= readSeen();
        const known = seen.current;
        const fresh = rows.filter(
          (row) => !known.has(row.id) && (!first || Date.now() - new Date(row.at).getTime() < FRESH_MS),
        );
        for (const row of rows) known.add(row.id);
        keepSeen(known);
        if (fresh.length > 0) {
          const now = Date.now();
          setCards((current) => [...fresh.map((row) => ({ ...row, shownAt: now })), ...current]);
          chime();
        }
      } catch {
        // Offline for a moment: the next reading catches up.
      } finally {
        busy = false;
      }
    };
    void read();
    const timer = setInterval(() => void read(), POLL_MS);
    const shown = () => void read();
    document.addEventListener('visibilitychange', shown);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [enabled]);

  // Each card goes by itself after a while.
  useEffect(() => {
    if (cards.length === 0) return;
    const timer = setInterval(() => {
      setCards((current) => current.filter((card) => Date.now() - card.shownAt < STAY_MS));
    }, 15_000);
    return () => clearInterval(timer);
  }, [cards.length]);

  if (!enabled || cards.length === 0) return null;

  const dismiss = (id: string) => setCards((current) => current.filter((card) => card.id !== id));
  const shown = cards.slice(0, MAX_SHOWN);

  return (
    <div className="pointer-events-none fixed top-24 end-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">
      {cards.length > 1 && (
        <div className="pointer-events-auto flex items-center justify-between self-stretch rounded-full bg-surface px-3 py-1 text-xs shadow-[var(--shadow-lg)] ring-1 ring-border-subtle">
          <span className="font-semibold text-content">{t('groupDone.count', { count: cards.length })}</span>
          <button type="button" onClick={() => setCards([])} className="font-semibold text-primary-text hover:underline">
            {t('groupDone.clearAll')}
          </button>
        </div>
      )}
      {shown.map((card, index) => (
        <div
          key={card.id}
          role="status"
          className={cn(index > 0 && 'hidden sm:block', 'pointer-events-auto overflow-hidden rounded-2xl bg-surface shadow-[var(--shadow-lg)] ring-1 ring-border-subtle animate-in')}
        >
          <div className="flex items-center gap-2 border-b border-border-subtle bg-success-subtle/60 px-3 py-2">
            <CheckCircle2 className="size-4 shrink-0 text-success-text" />
            <p className="min-w-0 flex-1 truncate text-sm font-bold text-success-text">{card.group}</p>
            <span className="shrink-0 text-[11px] tabular-nums text-content-tertiary">{CLOCK.format(new Date(card.at))}</span>
            <button
              type="button"
              onClick={() => dismiss(card.id)}
              aria-label={t('groupDone.dismiss')}
              className="-me-1 inline-flex size-7 shrink-0 items-center justify-center rounded-full text-content-tertiary hover:bg-surface hover:text-content"
            >
              <X className="size-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              dismiss(card.id);
              router.push('/bank');
            }}
            className="block w-full px-3 py-2.5 text-start hover:bg-surface-sunken/60"
          >
            <p className="text-[11px] font-medium text-content-tertiary">{t('groupDone.title')}</p>
            <div className="mt-0.5 flex items-baseline justify-between gap-3">
              <p className="text-xl font-extrabold tabular-nums text-content">
                {card.amount ? <Money value={card.amount} currency={card.currency ?? undefined} /> : '—'}
              </p>
              {card.reference && <span className="ltr-content shrink-0 font-mono text-[11px] text-content-tertiary">{card.reference}</span>}
            </div>
            {(card.account || card.name) && (
              <div className="mt-1.5 flex min-w-0 items-center gap-2 text-sm">
                {card.account && <span className="ltr-content shrink-0 font-mono font-semibold text-content">{card.account}</span>}
                {card.name && <span className="min-w-0 truncate text-content-secondary">{card.name}</span>}
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 font-semibold',
                  card.how === 'receipt' ? 'bg-primary-subtle text-primary-text' : 'bg-surface-sunken text-content-secondary',
                )}
              >
                {card.how === 'receipt' ? t('groupDone.byReceipt') : t('groupDone.byLike')}
              </span>
              {card.who && <span className="truncate text-content-tertiary">{t('groupDone.by', { name: card.who })}</span>}
            </div>
          </button>
        </div>
      ))}
    </div>
  );
}
