'use client';

import { useEffect, useState } from 'react';
import { useLocale } from '@/i18n/provider';
import { Lightbox } from '../(app)/manage/inbox/chat-ui';

/**
 * Every photo in the system that used to open in a new tab opens in the viewer
 * instead, where it can be read and copied from: a receipt under a transfer, a
 * TikTok withdrawal, a group's photo, a notice's screenshot.
 *
 * One listener for the whole app rather than a change in each screen: a link
 * that opens in a new tab and shows a picture is a photo to view. A click with
 * Ctrl, Cmd, Shift or the middle button still opens the tab, as it always did.
 */
export function PhotoLinks() {
  const { t } = useLocale();
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.('a[target="_blank"]') as HTMLAnchorElement | null;
      if (!link || !link.querySelector('img')) return;
      const href = link.getAttribute('href');
      if (!href || !href.startsWith('/api/')) return;
      event.preventDefault();
      setSrc(href);
    };
    document.addEventListener('click', click);
    return () => document.removeEventListener('click', click);
  }, []);

  return <Lightbox src={src} onClose={() => setSrc(null)} label={t('imageReader.title')} />;
}
