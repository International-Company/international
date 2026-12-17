import { Skeleton } from './primitives';

/** Shown the moment a page is chosen, while the page itself is on its way. */
export function PageLoading() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" data-page-loading="">
      <div className="space-y-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <Skeleton className="h-32 w-full rounded-[var(--radius-card)]" />
      <Skeleton className="h-64 w-full rounded-[var(--radius-card)]" />
    </div>
  );
}
