'use client';

import { formatAmount, formatDateTime } from '@/i18n/format';
import { useLocale } from '@/i18n/provider';
import { Dialog } from '@/ui/overlay';
import { receiptSrc, type Item } from './types';

/** One transfer carried out, in full, with its receipts: what a customer asking after it is told. */
export function ItemDialog({
  item,
  open,
  onClose,
  onPhoto,
}: {
  item: Item | null;
  open: boolean;
  onClose: () => void;
  onPhoto: (src: string) => void;
}) {
  const { t, locale } = useLocale();
  if (!item) return null;
  const facts: [string, string | null, boolean][] = [
    [t('inquiryBank.col.account'), item.account, true],
    [t('inquiryBank.col.bank'), item.bank, false],
    [t('inquiryBank.col.at'), formatDateTime(item.at, locale), false],
    [t('inquiryBank.col.by'), item.by, false],
    [t('inquiryBank.number'), item.reference, true],
  ];
  return (
    <Dialog open={open} onClose={onClose} title={item.name?.trim() || t('inquiryBank.transfer')} size="md">
      <div className="space-y-4">
        <div>
          <p dir="ltr" className="text-2xl font-bold tabular-nums text-content rtl:text-right">
            {formatAmount(item.amount, locale)} {item.currency}
          </p>
          {item.sent && (
            <p className="mt-1 text-sm font-medium text-warning-text">
              {t('inquiryBank.partly', { amount: `${formatAmount(item.sent, locale)} ${item.currency}` })}
            </p>
          )}
        </div>
        <dl className="divide-y divide-border-subtle rounded-xl px-3 ring-1 ring-border-subtle">
          {facts
            .filter(([, value]) => value)
            .map(([label, value, ltr]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 py-2.5 text-sm">
                <dt className="shrink-0 text-content-secondary">{label}</dt>
                <dd dir={ltr ? 'ltr' : undefined} className="min-w-0 select-all break-all text-end font-medium tabular-nums text-content">
                  {value}
                </dd>
              </div>
            ))}
        </dl>
        {item.receipts.length === 0 ? (
          <p className="text-sm text-content-tertiary">{t('inquiryBank.noReceipt')}</p>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {item.receipts.map((file, index) => (
              <button
                key={file}
                type="button"
                onClick={() => onPhoto(receiptSrc(item, file))}
                className="overflow-hidden rounded-xl bg-surface-sunken ring-1 ring-border-subtle hover:ring-primary"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={receiptSrc(item, file)} alt={`${t('inquiryBank.receipt')} ${index + 1}`} className="h-44 w-full object-cover object-top" />
              </button>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
