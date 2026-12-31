'use client';

import { useCallback, useState } from 'react';
import { Copy, ExternalLink, Link2, Share2 } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { describeFailure } from '@/lib/failure';
import { Button } from '@/ui/primitives';
import { DropdownMenu, MenuItem, useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';

/**
 * A USDT deal's tracking link, for the customer: copied, shared, or opened to
 * see what they will see. Made on the server the first time it is asked for,
 * and fetched as the menu opens, so the click that shares has it already —
 * a phone's share sheet must open inside that click.
 */
export function TrackLinkButton({
  transactionId,
  compact = false,
  size = 'md',
  variant = 'secondary',
}: {
  transactionId: string;
  compact?: boolean;
  size?: 'sm' | 'md';
  variant?: 'secondary' | 'ghost';
}) {
  const { t } = useLocale();
  const toast = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (): Promise<string | null> => {
    if (url) return url;
    try {
      const answer = await api.post<{ url: string }>(`/api/usdt/track/${transactionId}`, {});
      setUrl(answer.url);
      setFailed(false);
      return answer.url;
    } catch (caught) {
      setFailed(true);
      const failure = describeFailure(caught, t as never);
      toast.error(failure.title, failure.body);
      return null;
    }
  }, [url, transactionId, toast, t]);

  const label = t('track.action');
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <DropdownMenu
      trigger={({ onClick, ...rest }) =>
        compact ? (
          <button
            type="button"
            onClick={() => {
              void load();
              onClick();
            }}
            title={label}
            aria-label={label}
            {...rest}
            className={cn(
              'flex size-10 items-center justify-center rounded-full text-content-tertiary sm:size-8',
              'transition-colors hover:bg-surface-sunken hover:text-content',
            )}
          >
            <Link2 className="size-4" />
          </button>
        ) : (
          <Button
            size={size}
            variant={variant}
            fullWidth={!compact && size === 'md'}
            icon={<Link2 />}
            onClick={() => {
              void load();
              onClick();
            }}
            {...rest}
          >
            {label}
          </Button>
        )
      }
    >
      {(close) => (
        <>
          <MenuItem
            icon={<Copy />}
            disabled={failed}
            onClick={async () => {
              close();
              const link = await load();
              if (!link) return;
              await navigator.clipboard.writeText(link).catch(() => undefined);
              toast.success(t('track.copied'));
            }}
          >
            {t('track.copy')}
          </MenuItem>
          {canShare && (
            <MenuItem
              icon={<Share2 />}
              disabled={!url}
              onClick={() => {
                close();
                if (url) void navigator.share({ url, title: t('track.shareTitle') }).catch(() => undefined);
              }}
            >
              {t('track.share')}
            </MenuItem>
          )}
          <MenuItem
            icon={<ExternalLink />}
            disabled={!url}
            onClick={() => {
              close();
              if (url) window.open(url, '_blank', 'noopener');
            }}
          >
            {t('track.open')}
          </MenuItem>
        </>
      )}
    </DropdownMenu>
  );
}
