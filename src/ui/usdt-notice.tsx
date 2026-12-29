'use client';

import { useState, type ReactNode } from 'react';
import { CheckCircle2, Copy, Download, ExternalLink, Timer } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { networkLabel } from '@/lib/network-label';
import { DateText, Money } from './display';
import { useToast } from './overlay';
import { Badge, Button } from './primitives';

export interface UsdtNotice {
  id: string;
  txHash: string;
  network: string;
  fromAddress: string | null;
  toAddress: string | null;
  amount: string;
  tokenSymbol: string;
  blockNumber: string | null;
  at: string;
  confirmed: boolean;
  confirmations: number;
  wallet: { label: string; labelAr: string };
  part: { number: number; amount: string } | null;
  explorer: { tx: string | null; name: string | null };
  /** What the deal was recorded at, in the money paid out for it; none before it is recorded. */
  recorded?: { amount: string; currency: string } | null;
}

/** The notices of the transfers behind a deal, as the network's API gave them. */
export function UsdtNotices({ dealId, reference, notices }: { dealId: string; reference: string; notices: UsdtNotice[] }) {
  return (
    <div className="space-y-3">
      {notices.map((notice, index) => (
        <UsdtNoticeCard
          key={notice.id}
          notice={notice}
          image={{
            src: `/api/usdt/notices/${dealId}/${notice.id}`,
            name: `USDT-${reference}${notices.length > 1 ? `-${index + 1}` : ''}.png`,
          }}
        />
      ))}
    </div>
  );
}

export function UsdtNoticeCard({ notice, image }: { notice: UsdtNotice; image?: { src: string; name: string } }) {
  const { t, ln } = useLocale();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const binance = notice.network === 'BINANCE';

  const copy = (value: string) => {
    void navigator.clipboard?.writeText(value);
    toast.success(t('chainTx.copied'));
  };

  /** On a phone its own share sheet, where the picture is kept or sent; elsewhere a file. */
  const save = async () => {
    if (!image) return;
    setSaving(true);
    try {
      const answer = await fetch(image.src);
      if (!answer.ok) throw new Error(String(answer.status));
      const blob = await answer.blob();
      const file = new File([blob], image.name, { type: 'image/png' });
      if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] }).catch((error: unknown) => {
          // Closed without choosing: nothing went wrong.
          if (!(error instanceof DOMException && error.name === 'AbortError')) throw error;
        });
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = image.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      toast.error(t('errors.title'), t('usdtNotice.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const code = (value: string) => (
    <span className="flex items-start gap-1">
      <span className="min-w-0 flex-1 break-all font-mono text-xs leading-5 text-content ltr-content">{value}</span>
      <button
        type="button"
        onClick={() => copy(value)}
        aria-label={t('chainTx.copy')}
        title={t('chainTx.copy')}
        className="-my-1 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-content-tertiary hover:bg-surface-sunken hover:text-content"
      >
        <Copy className="size-3.5" />
      </button>
    </span>
  );

  return (
    <section className="overflow-hidden rounded-2xl bg-surface ring-1 ring-border-subtle">
      <header className="flex flex-wrap items-center justify-between gap-2 bg-surface-sunken px-3 py-2.5">
        <span>
          <span className="block text-xs text-content-secondary">{t('usdtNotice.title')}</span>
          <span className="text-lg font-bold tabular-nums text-content">
            <Money value={notice.amount} currency={notice.tokenSymbol} />
          </span>
        </span>
        <Badge tone={notice.confirmed ? 'success' : 'warning'}>
          {notice.confirmed ? <CheckCircle2 className="me-1 inline size-3.5" /> : <Timer className="me-1 inline size-3.5" />}
          {t(notice.confirmed ? 'usdtNotice.confirmed' : 'usdtNotice.pending')}
        </Badge>
      </header>

      <dl className="divide-y divide-border-subtle px-3 text-sm">
        {notice.recorded && (
          <Line label={t('usdtNotice.recorded')}>
            <span className="font-bold tabular-nums">
              <Money value={notice.recorded.amount} currency={notice.recorded.currency} />
            </span>
          </Line>
        )}
        {notice.part && (
          <Line label={t(notice.part.number === 1 ? 'usdtNotice.firstPart' : 'usdtNotice.secondPart')}>
            <Money value={notice.part.amount} currency={notice.tokenSymbol} />
          </Line>
        )}
        <Line label={t('chainTx.network')}>{networkLabel(notice.network)}</Line>
        <Line label={t('usdtNotice.arrivedAt')}>
          <DateText value={notice.at} withTime />
        </Line>
        {notice.fromAddress && <Line wide label={t('chainTx.from')}>{code(notice.fromAddress)}</Line>}
        {notice.toAddress && (
          <Line wide label={t('chainTx.to')}>
            <span className="block text-xs font-semibold text-content">{ln(notice.wallet, 'label')}</span>
            {code(notice.toAddress)}
          </Line>
        )}
        <Line wide label={t(binance ? 'usdtNotice.binanceId' : 'chainTx.hash')}>{code(notice.txHash)}</Line>
        {notice.blockNumber && (
          <Line label={t('chainTx.block')}>
            <span className="tabular-nums ltr-content">{Number(notice.blockNumber).toLocaleString('en-US')}</span>
          </Line>
        )}
        {!binance && notice.confirmations > 0 && (
          <Line label={t('usdtNotice.confirmations')}>
            <span className="tabular-nums ltr-content">{notice.confirmations.toLocaleString('en-US')}</span>
          </Line>
        )}
      </dl>

      {(notice.explorer.tx || image) && (
        <footer className="flex flex-wrap gap-2 border-t border-border-subtle p-3">
          {notice.explorer.tx && (
            <a
              href={notice.explorer.tx}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border border-border-base px-3 text-sm font-medium text-content-secondary transition-colors hover:border-primary hover:text-primary-text"
            >
              <ExternalLink className="size-4" />
              {t('usdtNotice.verify', { name: notice.explorer.name ?? '' })}
            </a>
          )}
          {image && (
            <Button type="button" size="sm" variant="secondary" className="min-h-9 flex-1" icon={<Download />} loading={saving} onClick={() => void save()}>
              {t('usdtNotice.save')}
            </Button>
          )}
        </footer>
      )}
    </section>
  );
}

/** A name and what it is; `wide` gives an address the whole width, under its name. */
function Line({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? 'py-2' : 'grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2 py-2'}>
      <dt className="text-xs leading-5 text-content-secondary">{label}</dt>
      <dd className="min-w-0 text-content">{children}</dd>
    </div>
  );
}
