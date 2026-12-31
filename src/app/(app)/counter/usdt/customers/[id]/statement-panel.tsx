'use client';

import { useState } from 'react';
import { Copy, Download, Send } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { describeFailure } from '@/lib/failure';
import { Button } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';

/** Today in the office's days, as a date field writes it. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' }).format(new Date());

/**
 * The customer's USDT statement for the days chosen: downloaded as a PDF made
 * on the server, or sent to one of their own groups from the company number.
 */
export function StatementPanel({
  customerId,
  groups,
}: {
  customerId: string;
  groups: { chatId: string; name: string | null }[];
}) {
  const { t } = useLocale();
  const toast = useToast();
  const [from, setFrom] = useState(() => `${today().slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [chatId, setChatId] = useState(groups[0]?.chatId ?? '');
  const [busy, setBusy] = useState<'download' | 'send' | null>(null);
  const wrong = !from || !to || from > to;

  const download = async () => {
    setBusy('download');
    toast.toast({ tone: 'neutral', title: t('dealLog.pdfMaking') });
    try {
      const response = await fetch(`/api/usdt/customers/${customerId}/statement?from=${from}&to=${to}`, { credentials: 'same-origin' });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { messageKey?: string } } | null;
        const key = body?.error?.messageKey;
        throw new Error(key ? t(key as never) : t('dealLog.pdfFailed'));
      }
      const blob = await response.blob();
      const disposition = response.headers.get('content-disposition') ?? '';
      const named = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1];
      const name = named ? decodeURIComponent(named) : 'usdt-statement.pdf';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      toast.success(t('dealLog.pdfSaved'), `\u2068${name}\u2069`);
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof Error && cause.message ? cause.message : t('dealLog.pdfFailed'));
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    setBusy('send');
    try {
      const answer = await api.post<{ lines: number }>(`/api/usdt/customers/${customerId}/statement`, { from, to, chatId });
      toast.success(t('usdtCustomers.statementSent'), t('usdtCustomers.statementLines', { count: answer.lines }));
    } catch (caught) {
      const failure = describeFailure(caught, t as never);
      toast.error(failure.title, failure.body);
    } finally {
      setBusy(null);
    }
  };

  const field = 'h-10 w-full rounded-[var(--radius-control)] border border-border-base bg-surface px-3 text-sm text-content';
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-content-secondary">
          {t('usdtCustomers.from')}
          <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} className={`${field} mt-1`} />
        </label>
        <label className="block text-xs text-content-secondary">
          {t('usdtCustomers.to')}
          <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} className={`${field} mt-1`} />
        </label>
      </div>
      <Button variant="secondary" fullWidth icon={<Download />} loading={busy === 'download'} disabled={wrong || busy !== null} onClick={() => void download()}>
        {t('usdtCustomers.download')}
      </Button>
      {groups.length > 0 ? (
        <div className="space-y-2 rounded-xl bg-success-subtle/40 p-2.5 ring-1 ring-success/20">
          {groups.length > 1 && (
            <select value={chatId} onChange={(event) => setChatId(event.target.value)} className={field}>
              {groups.map((group) => (
                <option key={group.chatId} value={group.chatId}>
                  {group.name ?? t('customerGroups.unnamed')}
                </option>
              ))}
            </select>
          )}
          <Button variant="primary" fullWidth icon={<Send />} loading={busy === 'send'} disabled={wrong || !chatId || busy !== null} onClick={() => void send()}>
            {groups.length === 1
              ? t('usdtCustomers.sendTo', { name: groups[0]!.name ?? t('customerGroups.unnamed') })
              : t('usdtCustomers.sendToGroup')}
          </Button>
        </div>
      ) : (
        <p className="text-xs text-content-tertiary">{t('usdtCustomers.noGroupForStatement')}</p>
      )}
    </div>
  );
}

/** An address or an account, copied with one press. */
export function CopyText({ value }: { value: string }) {
  const { t } = useLocale();
  const toast = useToast();
  return (
    <button
      type="button"
      title={t('common.copy')}
      aria-label={t('common.copy')}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => toast.success(t('common.copied')));
      }}
      className="flex size-8 shrink-0 items-center justify-center rounded-full text-content-tertiary transition-colors hover:bg-surface-sunken hover:text-content"
    >
      <Copy className="size-3.5" />
    </button>
  );
}
