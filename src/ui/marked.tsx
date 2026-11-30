'use client';

import { matchSpan } from '@/lib/arabic-search';

/**
 * A value with what was typed marked in it, as search results show it — the
 * match found however it was spelt, in words or in the digits of a number.
 */
export function Marked({ text, query, className }: { text: string; query: string; className?: string }) {
  const span = query.trim() ? matchSpan(text, query) : null;
  if (!span) return <span className={className}>{text}</span>;
  return (
    <span className={className}>
      {text.slice(0, span[0])}
      <mark className="rounded-sm bg-yellow-200/80 px-0.5 text-inherit dark:bg-yellow-400/30">{text.slice(span[0], span[1])}</mark>
      {text.slice(span[1])}
    </span>
  );
}
