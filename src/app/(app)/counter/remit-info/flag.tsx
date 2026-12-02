'use client';

import { useState } from 'react';
import { cn } from '@/ui/utils';

/**
 * A country's flag: the picture when it loads, the country's two letters
 * otherwise — Windows shows flag emoji as letters anyway, so the letters are
 * the honest fallback rather than a broken image.
 */
export function Flag({ code, className }: { code: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        className={cn(
          'inline-flex items-center justify-center rounded-md bg-surface-sunken font-mono text-[11px] font-bold text-content-secondary ring-1 ring-border-subtle',
          className,
        )}
      >
        {code}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`https://flagcdn.com/w80/${code.toLowerCase()}.png`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className={cn('rounded-md object-cover shadow-sm ring-1 ring-black/10', className)}
    />
  );
}
