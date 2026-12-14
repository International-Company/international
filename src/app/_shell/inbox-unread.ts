'use client';

import { useEffect, useRef, useState } from 'react';

/** A short tone when a customer writes. Silent where the browser will not play it. */
function chime() {
  try {
    const Context =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return;
    const context = new Context();
    const tone = context.createOscillator();
    const level = context.createGain();
    tone.frequency.value = 880;
    level.gain.setValueAtTime(0.12, context.currentTime);
    level.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.35);
    tone.connect(level).connect(context.destination);
    tone.start();
    tone.stop(context.currentTime + 0.35);
    tone.onended = () => void context.close();
  } catch {
    // Sound is a nicety; the count beside the inbox shows it regardless.
  }
}

/** A customer who has waited on an answer past the office's limit. */
export interface LateCustomer {
  key: string;
  name: string | null;
  phone: string | null;
}

/**
 * How many customer messages wait unread for this person — the private number's
 * and their own number's — read every few seconds on whatever page they are on,
 * with a tone when more arrive. Nothing is asked while the tab is hidden; it
 * catches up when shown, and only then sounds.
 */
export function useInboxUnread(
  enabled: boolean,
  /** Told once of each customer who has just waited too long: the inquiries desk's. */
  onLate?: (late: LateCustomer[]) => void,
): number {
  const [count, setCount] = useState(0);
  const last = useRef<number | null>(null);
  const told = useRef<Set<string> | null>(null);
  const tell = useRef(onLate);
  tell.current = onLate;

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    const read = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch('/api/inbox/unread', { cache: 'no-store' });
        if (!response.ok || stopped) return;
        // Only the person's own number: the private number's conversations are not on the screen.
        const body = (await response.json()) as { data?: { mine?: number; late?: LateCustomer[] }; mine?: number };
        const total = body.data?.mine ?? body.mine ?? 0;
        if (last.current !== null && total > last.current) chime();
        last.current = total;
        setCount(total);
        const late = body.data?.late ?? [];
        // Those already late when the page opened are on the inbox's strip, not announced one by one.
        const fresh = told.current ? late.filter((entry) => !told.current!.has(entry.key)) : [];
        told.current = new Set([...(told.current ?? []), ...late.map((entry) => entry.key)]);
        if (fresh.length) {
          chime();
          tell.current?.(fresh);
        }
      } catch {
        // Offline for a moment: the next reading catches up.
      }
    };
    void read();
    const timer = setInterval(() => void read(), 15_000);
    const shown = () => void read();
    document.addEventListener('visibilitychange', shown);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [enabled]);

  return count;
}
