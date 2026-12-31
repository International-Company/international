'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** While the deal is still moving, the page asks again every so often, and when the phone comes back to it. */
export function KeepFresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), seconds * 1000);
    const back = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [router, seconds]);
  return null;
}
