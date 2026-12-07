'use client';

import { useEffect, useRef } from 'react';

/**
 * One signal for "the teller's cash just changed", so every figure on the
 * machine screen follows at once: an exchange recorded, one deleted, a wallet
 * cash-out or top-up. What moves the money elsewhere (another screen, another
 * device, the manager) is caught when the screen comes back into view and on a
 * slow tick while it is open.
 */

const EVENT = 'counter:money-moved';
const TICK_MS = 30_000;

export function announceMoneyMoved(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENT));
}

export function useMoneyMoved(reload: () => void): void {
  const latest = useRef(reload);
  latest.current = reload;

  useEffect(() => {
    const run = () => latest.current();
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    window.addEventListener(EVENT, run);
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') run();
    }, TICK_MS);
    return () => {
      window.removeEventListener(EVENT, run);
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, []);
}
