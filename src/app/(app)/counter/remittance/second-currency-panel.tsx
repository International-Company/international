'use client';

import { ArrowLeftRight, Banknote, Landmark, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { cn } from '@/ui/utils';

/**
 * Part of a remittance paid in other money: which money, how it came — notes, or
 * a transfer into one of the office's accounts — and how much of it was taken.
 * No price: what was taken is written down as it was taken. Either it stands for
 * part of the sum, or it is the commission, taken on top of a sum paid in full.
 */
export function SecondCurrencyPanel({
  currencies,
  remittanceCurrency,
  currency,
  onCurrency,
  amount,
  onAmount,
  fee,
  onFee,
  byTransfer,
  onByTransfer,
  channel,
  onChannel,
  channels,
  onClose,
}: {
  currencies: { code: string; nameAr: string }[];
  remittanceCurrency: string;
  currency: string;
  onCurrency: (code: string) => void;
  amount: string;
  onAmount: (raw: string) => void;
  /** The commission, on top of the sum, rather than part of the sum. */
  fee: boolean;
  onFee: (next: boolean) => void;
  /** Transferred into an office account rather than handed over. */
  byTransfer: boolean;
  onByTransfer: (next: boolean) => void;
  channel: string;
  onChannel: (next: string) => void;
  /** The office's accounts; none, and only notes can be taken. */
  channels: string[];
  onClose: () => void;
}) {
  const { t } = useLocale();
  const others = currencies.filter((entry) => entry.code !== remittanceCurrency);

  return (
    <div className="mt-3 space-y-3 rounded-2xl bg-surface-sunken p-3 ring-1 ring-border-subtle">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-content">
          <ArrowLeftRight className="size-4 text-primary-text" />
          {t('remittance.second.title', { currency })}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('remittance.second.remove')}
          title={t('remittance.second.remove')}
          className="inline-flex size-8 items-center justify-center rounded-full text-content-tertiary hover:bg-surface hover:text-content"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {others.map((entry) => (
          <button
            key={entry.code}
            type="button"
            aria-pressed={currency === entry.code}
            onClick={() => onCurrency(entry.code)}
            className={cn(
              'h-8 rounded-full px-3 text-xs font-semibold transition-colors',
              currency === entry.code ? 'bg-primary text-white' : 'bg-surface text-content-secondary ring-1 ring-border-subtle hover:text-content',
            )}
          >
            {entry.code} — {entry.nameAr}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-content-tertiary">{t('remittance.second.what')}</span>
        <div className="flex gap-1 rounded-full bg-surface p-1 ring-1 ring-border-subtle">
          {([false, true] as const).map((option) => (
            <button
              key={String(option)}
              type="button"
              aria-pressed={fee === option}
              onClick={() => onFee(option)}
              className={cn(
                'h-8 rounded-full px-3 text-xs font-semibold transition-colors',
                fee === option ? 'bg-primary text-white shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
              )}
            >
              {option ? t('remittance.second.fee') : t('remittance.second.part')}
            </button>
          ))}
        </div>
      </div>
      {fee && <p className="text-[0.6875rem] text-content-tertiary">{t('remittance.second.feeNote')}</p>}

      <AmountField
        label={t(fee ? 'remittance.second.feeAmount' : 'remittance.second.amount', { currency })}
        currency={currency}
        value={amount}
        onChange={onAmount}
      />
      <MethodChoice byTransfer={byTransfer} onByTransfer={onByTransfer} channel={channel} onChannel={onChannel} channels={channels} />
    </div>
  );
}

/** An amount taken in one currency, typed. */
function AmountField({ label, currency, value, onChange }: { label: string; currency: string; value: string; onChange: (raw: string) => void }) {
  return (
    <label className="block">
      <span className="text-xs text-content-tertiary">{label}</span>
      <div className="mt-1 flex h-12 items-center gap-2 rounded-xl bg-surface px-3 ring-1 ring-transparent focus-within:ring-primary">
        <span className="text-xs font-semibold text-content-tertiary">{currency}</span>
        <input
          type="text"
          dir="ltr"
          inputMode="decimal"
          autoComplete="off"
          data-zoom-safe=""
          value={value}
          placeholder="0"
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => onChange(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-end text-lg font-semibold tabular-nums text-content outline-none placeholder:text-content-tertiary"
        />
      </div>
    </label>
  );
}

/** One way the customer paid, as the summary lists it. */
export interface PaymentLine {
  amount: string;
  currency: string;
  /** Notes, or a transfer into this account. */
  account: string | null;
  /** The commission, paid on top of the sum. */
  fee?: boolean;
}

/**
 * How the customer paid, line by line, beside the remittance's sum: what the
 * teller reads back to the customer before recording it.
 */
export function PaymentSummary({ lines, total, currency }: { lines: PaymentLine[]; total: string; currency: string }) {
  const { t } = useLocale();
  return (
    <div className="mt-3 rounded-2xl bg-surface-sunken p-3 ring-1 ring-border-subtle">
      <p className="text-xs font-semibold text-content-secondary">{t('remittance.second.summary')}</p>
      <ul className="mt-2 divide-y divide-border-subtle">
        {lines.map((line, index) => (
          <li key={index} className="flex items-center justify-between gap-3 py-2">
            <span className="inline-flex min-w-0 items-center gap-2 text-sm text-content-secondary">
              {line.account ? <Landmark className="size-4 shrink-0 text-primary-text" /> : <Banknote className="size-4 shrink-0 text-success-text" />}
              <span className="truncate">
                {line.fee ? `${t('remittance.second.fee')} · ` : ''}
                {line.account ? `${t('remittance.second.transfer')} · ${line.account}` : t('remittance.second.cash')}
              </span>
            </span>
            <span className="text-end">
              <span className="block font-semibold tabular-nums text-content ltr-content">
                {line.amount} {line.currency}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-1 flex items-center justify-between gap-3 border-t border-border-subtle pt-2">
        <span className="text-sm font-semibold text-content">{t('remittance.second.total')}</span>
        <span className="font-bold tabular-nums text-content ltr-content">
          {total} {currency}
        </span>
      </div>
    </div>
  );
}

/**
 * How one currency of the payment came: notes into the till of whoever records
 * it, or a transfer into one of the office's accounts — and which.
 */
function MethodChoice({
  byTransfer,
  onByTransfer,
  channel,
  onChannel,
  channels,
}: {
  byTransfer: boolean;
  onByTransfer: (next: boolean) => void;
  channel: string;
  onChannel: (next: string) => void;
  channels: string[];
}) {
  const { t } = useLocale();
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-content-tertiary">{t('remittance.second.how')}</span>
        <div className="flex gap-1 rounded-full bg-surface p-1 ring-1 ring-border-subtle">
          {([false, true] as const).map((option) => (
            <button
              key={String(option)}
              type="button"
              aria-pressed={byTransfer === option}
              disabled={option && channels.length === 0}
              onClick={() => onByTransfer(option)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors disabled:opacity-40',
                byTransfer === option ? 'bg-primary text-white shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
              )}
            >
              {option ? <Landmark className="size-3.5" /> : <Banknote className="size-3.5" />}
              {option ? t('remittance.second.transfer') : t('remittance.second.cash')}
            </button>
          ))}
        </div>
      </div>
      {byTransfer && (
        <label className="block">
          <span className="text-xs text-content-tertiary">{t('machine.intakeInto')}</span>
          <select
            value={channel}
            onChange={(event) => onChannel(event.target.value)}
            className="mt-1 h-11 w-full rounded-xl bg-surface px-3 text-sm font-medium text-content outline-none ring-1 ring-border-subtle focus:ring-primary"
          >
            {channels.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="text-[0.6875rem] text-content-tertiary">
        {byTransfer ? t('remittance.second.toAccount') : t('remittance.second.toTill')}
      </p>
    </div>
  );
}

/**
 * The remittance's own money beside the other: how much was taken in it, and
 * how — notes or a transfer — laid out as the other money's panel is.
 */
export function OwnCurrencyPanel({
  currency,
  amount,
  onAmount,
  byTransfer,
  onByTransfer,
  channel,
  onChannel,
  channels,
}: {
  currency: string;
  /** What was taken in it, as typed. */
  amount: string;
  onAmount: (raw: string) => void;
  byTransfer: boolean;
  onByTransfer: (next: boolean) => void;
  channel: string;
  onChannel: (next: string) => void;
  channels: string[];
}) {
  const { t } = useLocale();
  return (
    <div className="space-y-3 rounded-2xl bg-surface-sunken p-3 ring-1 ring-border-subtle">
      <span className="block text-sm font-semibold text-content">{t('remittance.second.firstTitle', { currency })}</span>
      <AmountField label={t('remittance.second.amount', { currency })} currency={currency} value={amount} onChange={onAmount} />
      <MethodChoice byTransfer={byTransfer} onByTransfer={onByTransfer} channel={channel} onChannel={onChannel} channels={channels} />
    </div>
  );
}
