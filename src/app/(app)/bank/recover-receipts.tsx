'use client';

import { useState } from 'react';
import { History } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { useLocale } from '@/i18n/provider';
import { say } from '@/lib/failure';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';

/**
 * Receipts of transfers forwarded by hand on WhatsApp, before the system could
 * tell where they went: looked for again in the groups and tied to their
 * transfers, each checked as any receipt is.
 */
export function RecoverReceipts({ onDone }: { onDone?: () => void }) {
  const { t } = useLocale();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const result = await api.post<{ photos: number; read: number; linked: number }>('/api/bank/receipts/recover', {});
      if (result.linked > 0) {
        toast.success(`رُبط ${result.linked} إشعاراً بحركاته`, `فُحصت ${result.read} صورة من ${result.photos} غير مربوطة في آخر يومين`);
      } else {
        toast.success('لم يُعثر على إشعارات جديدة لربطها', `فُحصت ${result.read} صورة من ${result.photos} غير مربوطة في آخر يومين`);
      }
      onDone?.();
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void run()}
      disabled={busy}
      title="يبحث في صور الإيصالات المرسلة في المجموعات خلال آخر يومين، ويربط كل إيصال بحركته — للحركات التي وُجّهت يدوياً من الهاتف"
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-xl bg-white/15 px-3 text-xs font-bold text-white ring-1 ring-white/25 hover:bg-white/25 disabled:opacity-60',
      )}
    >
      <History className={cn('size-4', busy && 'animate-spin')} />
      {busy ? 'جارٍ البحث…' : 'استرجاع الإشعارات'}
    </button>
  );
}
