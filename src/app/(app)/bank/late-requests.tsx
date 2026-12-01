'use client';

import { useCallback, useEffect, useState } from 'react';
import { Clock3, Plus, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Money } from '@/ui/display';
import { Button } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';

interface Late {
  id: string;
  senderName: string | null;
  text: string;
  account: string;
  name: string | null;
  channel: string | null;
  amount: string;
  currency: string;
  sentAt: string;
}

const clock = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/**
 * Transfers asked in the groups while WhatsApp was down, which reached the
 * system only when it came back. The bot never adds them by itself — they may
 * have been sent by hand meanwhile — so a person adds each, or puts it aside.
 * Shows nothing when there are none.
 */
export function LateRequests({ onAdded }: { onAdded?: () => void }) {
  const { t } = useLocale();
  const toast = useToast();
  const [rows, setRows] = useState<Late[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<Late[]>('/api/bank/late-requests')
      .then(setRows)
      .catch(() => setRows([]));
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const decide = async (row: Late, action: 'ADD' | 'DISMISS') => {
    setBusy(row.id);
    try {
      await api.post('/api/bank/late-requests', { id: row.id, action });
      setRows((current) => current.filter((entry) => entry.id !== row.id));
      if (action === 'ADD') {
        toast.success('أُضيف الطلب إلى القائمة');
        onAdded?.();
      }
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
      load();
    } finally {
      setBusy(null);
    }
  };

  if (rows.length === 0) return null;
  return (
    <section className="space-y-2 rounded-2xl bg-warning-subtle/60 p-3 ring-1 ring-warning/30">
      <div className="flex items-start gap-2">
        <Clock3 className="mt-0.5 size-4 shrink-0 text-warning-text" />
        <div>
          <p className="text-sm font-bold">طلبات وصلت متأخرة ({rows.length})</p>
          <p className="text-xs text-content-secondary">
            كُتبت في المجموعات والواتساب منقطع، ووصلت للنظام بعد عودته. لم يُضفها البوت وحده لأنها ربما نُفّذت يدوياً — تأكد ثم أضفها أو تجاهلها.
          </p>
        </div>
      </div>
      <ul className="space-y-1">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-surface px-3 py-2 text-sm">
            <span className="font-black tabular-nums">
              <Money value={row.amount} currency={row.currency} />
            </span>
            <span className="font-mono text-xs font-bold" dir="ltr">
              {row.account}
            </span>
            {row.name && <span className="text-xs text-content-secondary">{row.name}</span>}
            {row.channel && <span className="text-xs text-content-tertiary">{row.channel}</span>}
            <span className="text-xs text-content-tertiary" dir="ltr">
              {clock(row.sentAt)}
            </span>
            {row.senderName && <span className="text-xs text-content-tertiary">· {row.senderName}</span>}
            <span className="ms-auto flex gap-1.5">
              <Button size="sm" icon={<Plus />} loading={busy === row.id} disabled={busy !== null} onClick={() => void decide(row, 'ADD')}>
                إضافة للقائمة
              </Button>
              <Button size="sm" variant="ghost" icon={<X />} disabled={busy !== null} onClick={() => void decide(row, 'DISMISS')}>
                تجاهل
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
