'use client';

import { useState } from 'react';
import { Check, Copy, Search } from 'lucide-react';
import { formatAmount, formatDateTime } from '@/i18n/format';
import { useLocale } from '@/i18n/provider';
import { copyText } from '@/ui/image-reader';
import { Dialog } from '@/ui/overlay';
import { OFFICE_ZONE, receiptSrc, type Item } from './types';

/** The money's name as the search reads it. */
const UNIT: Record<string, string> = { ILS: 'شيكل', USD: 'دولار', JOD: 'دينار', EUR: 'يورو' };

interface Fact {
  label: string;
  value: string | null;
  ltr?: boolean;
  copy?: boolean;
}

/**
 * One transfer carried out, in full, with its receipts: what a customer asking
 * after it is told. Its numbers are copied with a press, and the other transfers
 * of the same name, account or sum are a press away.
 */
export function ItemDialog({
  item,
  open,
  onClose,
  onPhoto,
  onSearch,
}: {
  item: Item | null;
  open: boolean;
  onClose: () => void;
  onPhoto: (src: string) => void;
  /** Every transfer that answers this, shown in the list. */
  onSearch: (term: string) => void;
}) {
  const { t, locale } = useLocale();
  const [copied, setCopied] = useState<string | null>(null);
  if (!item) return null;

  const name = item.name?.trim() || null;
  const account = item.account?.trim() || null;
  const sum = formatAmount(item.amount, locale).replace(/,/g, '').replace(/\.00$/, '');
  const facts: Fact[] = [
    { label: t('inquiryBank.col.account'), value: account, ltr: true, copy: true },
    { label: t('inquiryBank.col.bank'), value: item.bank },
    { label: t('inquiryBank.col.at'), value: formatDateTime(item.at, locale, OFFICE_ZONE) },
    { label: t('inquiryBank.col.by'), value: item.by },
    { label: t('inquiryBank.number'), value: item.reference, ltr: true, copy: true },
    ...item.codes.map((code) => ({ label: t('inquiryBank.code'), value: code, ltr: true, copy: true })),
  ];
  const similar = [
    ...(name ? [{ label: t('inquiryBank.sameName'), term: name }] : []),
    ...(account ? [{ label: t('inquiryBank.sameAccount'), term: account }] : []),
    { label: t('inquiryBank.sameAmount'), term: `${sum} ${UNIT[item.currency] ?? ''}`.trim() },
  ];
  const copy = async (value: string) => {
    if (!(await copyText(value))) return;
    setCopied(value);
    setTimeout(() => setCopied((now) => (now === value ? null : now)), 1500);
  };

  return (
    <Dialog open={open} onClose={onClose} title={name ?? t('inquiryBank.transfer')} size="md">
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
            .filter((fact) => fact.value)
            .map((fact) => (
              <div key={`${fact.label}:${fact.value}`} className="flex min-h-11 items-center justify-between gap-2 py-1 text-sm">
                <dt className="shrink-0 text-content-secondary">{fact.label}</dt>
                <dd className="flex min-w-0 items-center gap-1 font-medium tabular-nums text-content">
                  {fact.copy && (
                    <button
                      type="button"
                      onClick={() => void copy(fact.value!)}
                      aria-label={`${t('inquiryBank.copy')} ${fact.label}`}
                      title={t('inquiryBank.copy')}
                      className="grid size-10 shrink-0 place-items-center rounded-full text-content-tertiary hover:bg-surface-sunken hover:text-content"
                    >
                      {copied === fact.value ? <Check className="size-4 text-success-text" /> : <Copy className="size-4" />}
                    </button>
                  )}
                  <span dir={fact.ltr ? 'ltr' : undefined} className="min-w-0 select-all break-all text-end">
                    {fact.value}
                  </span>
                </dd>
              </div>
            ))}
        </dl>
        <div>
          <p className="mb-1.5 text-xs font-medium text-content-secondary">{t('inquiryBank.similar')}</p>
          <div className="flex flex-wrap gap-2">
            {similar.map(({ label, term }) => (
              <button
                key={label}
                type="button"
                onClick={() => onSearch(term)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-primary-text ring-1 ring-border-subtle hover:bg-primary-subtle"
              >
                <Search className="size-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>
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
