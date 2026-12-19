'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

const EVERY_MS = 30_000;
/** Said by the counts screen when one is approved or returned, so the number follows at once. */
export const COUNTS_CHANGED = 'ifms:counts-waiting';

/** How many tellers' own counts wait for this manager, for the number beside the page in the menu. */
export function useCountsWaiting(enabled: boolean): number {
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const read = () => {
      if (document.hidden) return;
      void api
        .get<{ waiting: number }>('/api/treasury/till-requests?count=1')
        .then((result) => setWaiting(result.waiting))
        .catch(() => undefined);
    };
    read();
    const timer = setInterval(read, EVERY_MS);
    window.addEventListener(COUNTS_CHANGED, read);
    return () => {
      clearInterval(timer);
      window.removeEventListener(COUNTS_CHANGED, read);
    };
  }, [enabled]);
  return waiting;
}
