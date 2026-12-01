'use client';

import { useCallback, useEffect, useState } from 'react';
import { Send, TriangleAlert } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';

interface Unsent {
  id: string;
  reference: string;
  kind: string;
  createdAt: string;
  teller: string | null;
  gave: string;
  took: string;
  group: string;
}

const clock = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/**
 * Deals recorded while WhatsApp was down, whose message never reached their
 * group: listed, and sent now — one, or all — each marked as sent late.
 * Shows nothing when there are none.
 */
export function UnsentDeals({ canManage }: { canManage: boolean }) {
  const { t } = useLocale();
  const toast = useToast();
  const [rows, setRows] = useState<Unsent[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<Unsent[]>('/api/admin/whatsapp/unsent')
      .then(setRows)
      .catch(() => setRows([]));
  }, []);
  useEffect(load, [load]);

  const send = async (body: { id: string } | { all: true }) => {
    setBusy('id' in body ? body.id : 'all');
    try {
      const result = await api.post<{ sent: number; failed: number; skipped: number }>('/api/admin/whatsapp/unsent', body);
      if (result.failed > 0) {
        toast.error('لم تُرسل كلها', `أُرسلت ${result.sent}، وتعذّر ${result.failed}. حاول مرة أخرى.`);
      } else {
        toast.success(result.sent === 1 ? 'أُرسلت الحركة للمجموعة' : `أُرسلت ${result.sent} حركة للمجموعات`);
      }
      load();
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setBusy(null);
    }
  };

  if (!rows || rows.length === 0) return null;
  return (
    <section className="space-y-2 rounded-xl bg-warning-subtle/60 p-3 ring-1 ring-warning/30">
      <div className="flex flex-wrap items-center gap-2">
        <TriangleAlert className="size-4 text-warning-text" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">حركات لم تُرسل للمجموعات ({rows.length})</p>
          <p className="text-xs text-content-secondary">
            سُجّلت والواتساب غير متصل، فلم تصل رسالتها لمجموعتها. تُرسل الآن كما هي، وفي أولها «أُرسلت متأخرة» مع وقت تسجيلها.
          </p>
        </div>
        {canManage && rows.length > 1 && (
          <Button size="sm" icon={<Send />} loading={busy === 'all'} disabled={busy !== null} onClick={() => void send({ all: true })}>
            إرسال الكل
          </Button>
        )}
      </div>
      <ul className="max-h-80 space-y-1 overflow-y-auto">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface px-3 py-2 text-xs">
            <span className="rounded-md bg-surface-sunken px-1.5 py-0.5 font-bold">{row.kind}</span>
            <span className="font-mono font-bold" dir="ltr">
              {row.reference}
            </span>
            <span className="tabular-nums text-content-tertiary" dir="ltr">
              {clock(row.createdAt)}
            </span>
            <span className="font-semibold tabular-nums" dir="ltr">
              {row.gave} → {row.took}
            </span>
            {row.teller && <span className="text-content-tertiary">{row.teller}</span>}
            <span className="text-content-tertiary">← {row.group}</span>
            {canManage && (
              <Button
                size="sm"
                variant="secondary"
                className="ms-auto"
                loading={busy === row.id}
                disabled={busy !== null && busy !== row.id}
                onClick={() => void send({ id: row.id })}
              >
                إرسال
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
