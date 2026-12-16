'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { isFar, writeRate } from '@/lib/rate-draft';
import { Field, Input } from '@/ui/form';
import { Dialog } from '@/ui/overlay';
import { Alert, Badge, Button } from '@/ui/primitives';
import { cn } from '@/ui/utils';
import type { Line } from './rate-card';

const EXAMPLE = 100;

/** The old prices and the new ones side by side, and what each means to a customer, before anything is published. */
export function ReviewDialog({
  open,
  lines,
  busy,
  error,
  onClose,
  onPublish,
}: {
  open: boolean;
  lines: Line[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onPublish: (input: { note: string; sure: boolean }) => void;
}) {
  const { t } = useLocale();
  const [note, setNote] = useState('');
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!open) return;
    setNote('');
    setSure(false);
  }, [open]);

  const farLine = (line: Line) =>
    Boolean(
      line.row &&
        line.buy !== null &&
        line.sell !== null &&
        (isFar(BigInt(line.row.buyRate), line.buy) || isFar(BigInt(line.row.sellRate), line.sell)),
    );
  const far = lines.filter(farLine);
  const channelName = (line: Line) => t(line.channel === 'BROKER' ? 'drawers.broker' : 'drawers.cash');
  const total = (rate: bigint) =>
    (Number(rate * BigInt(EXAMPLE)) / 1e8).toLocaleString('en-US', { maximumFractionDigits: 2 });

  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      title={t('rates.reviewTitle')}
      description={t('rates.reviewHint')}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            icon={<Check />}
            loading={busy}
            disabled={lines.length === 0 || (far.length > 0 && !sure)}
            onClick={() => onPublish({ note: note.trim(), sure })}
          >
            {t('rates.publishNow')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="danger">{error}</Alert>}
        <ul className="space-y-2">
          {lines.map((line) => (
            <li
              key={line.key}
              className={cn('rounded-xl p-3 ring-1', farLine(line) ? 'ring-warning bg-warning-subtle/40' : 'ring-border-subtle')}
            >
              <div className="mb-2 flex items-center gap-2">
                <span dir="ltr" className="font-mono text-sm font-bold text-content">
                  {line.base}/{line.quote}
                </span>
                <Badge tone={line.channel === 'BROKER' ? 'primary' : 'neutral'}>{channelName(line)}</Badge>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(['buy', 'sell'] as const).map((side) => {
                  const before = line.row ? BigInt(side === 'buy' ? line.row.buyRate : line.row.sellRate) : null;
                  const after = line[side]!;
                  return (
                    <div key={side} className="text-sm">
                      <p className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-xs text-content-secondary">
                          {t(side === 'buy' ? 'rates.buyRate' : 'rates.sellRate')}
                        </span>
                        {before !== after && (
                          <span className="tabular-nums text-content-tertiary line-through">
                            {before === null ? '' : writeRate(before)}
                          </span>
                        )}
                        <span className={cn('text-base tabular-nums text-content', before !== after && 'font-bold')}>
                          {writeRate(after)}
                        </span>
                      </p>
                      <p className="text-xs text-content-secondary">
                        {t(side === 'buy' ? 'rates.exampleBuy' : 'rates.exampleSell', {
                          amount: EXAMPLE,
                          base: line.base,
                          total: total(after),
                          quote: line.quote,
                        })}
                      </p>
                    </div>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>

        {far.length > 0 && (
          <Alert tone="warning" icon={<AlertTriangle />} title={t('rates.farTitle')}>
            <p>{t('rates.farBody', { pairs: far.map((line) => `${line.base}/${line.quote} ${channelName(line)}`).join('، ') })}</p>
            <label className="mt-2 flex min-h-9 cursor-pointer items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={sure}
                onChange={(event) => setSure(event.target.checked)}
                className="size-5 accent-[var(--primary)]"
              />
              {t('rates.farSure')}
            </label>
          </Alert>
        )}

        <Field label={t('rates.note')}>
          {(props) => <Input {...props} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />}
        </Field>
      </div>
    </Dialog>
  );
}
