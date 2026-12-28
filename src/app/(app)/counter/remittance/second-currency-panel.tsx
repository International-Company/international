'use client';

import { ArrowLeftRight, Banknote, Landmark, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { cn } from '@/ui/utils';

/**
 * Part of a remittance paid in other money: which money, how much of it, how it
 * came — notes, or a transfer into one of the office's accounts — and the price
 * agreed for it at the counter; then what it comes to in the remittance's money
 * and what is left to pay in it. Only shows; the remittance screen works the
 * figures out and sends them.
 */
export function SecondCurrencyPanel({
  currencies,
  remittanceCurrency,
  currency,
  onCurrency,
  amount,
  onAmount,
  price,
  onPrice,
  byTransfer,
  onByTransfer,
  channel,
  onChannel,
  channels,
  base,
  quote,
  boardPrice,
  converted,
  rest,
  tooMuch,
  profit,
  onClose,
}: {
  currencies: { code: string; nameAr: string }[];
  remittanceCurrency: string;
  currency: string;
  onCurrency: (code: string) => void;
  amount: string;
  onAmount: (raw: string) => void;
  price: string;
  onPrice: (raw: string) => void;
  /** Transferred into an office account rather than handed over. */
  byTransfer: boolean;
  onByTransfer: (next: boolean) => void;
  channel: string;
  onChannel: (next: string) => void;
  /** The office's accounts; none, and only notes can be taken. */
  channels: string[];
  /** How the price is written: 1 {base} = {price} {quote}. */
  base: string;
  quote: string;
  /** The board's price for it, already formatted, when there is one. */
  boardPrice: string | null;
  /** Formatted, in the remittance's money; null until both figures are typed. */
  converted: string | null;
  rest: string | null;
  tooMuch: boolean;
  /** What the office keeps on the exchange, formatted; null when not shown. */
  profit: { text: string; negative: boolean } | null;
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

      {/* How the other money came: notes to the till, or a transfer to an account. */}
      <MethodChoice byTransfer={byTransfer} onByTransfer={onByTransfer} channel={channel} onChannel={onChannel} channels={channels} />

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-xs text-content-tertiary">{t('remittance.second.amount', { currency })}</span>
          <div className="mt-1 flex h-12 items-center gap-2 rounded-xl bg-surface px-3 ring-1 ring-transparent focus-within:ring-primary">
            <span className="text-xs font-semibold text-content-tertiary">{currency}</span>
            <input
              type="text"
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              data-zoom-safe=""
              value={amount}
              placeholder="0"
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => onAmount(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-end text-lg font-semibold tabular-nums text-content outline-none placeholder:text-content-tertiary"
            />
          </div>
        </label>
        <label className="block">
          <span className="text-xs text-content-tertiary">{t('remittance.second.price')}</span>
          <div dir="ltr" className="mt-1 flex h-12 items-center gap-2 rounded-xl bg-surface px-3 ring-1 ring-transparent focus-within:ring-primary">
            <span className="shrink-0 text-xs font-semibold text-content-tertiary">1 {base} =</span>
            <input
              type="text"
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              data-zoom-safe=""
              value={price}
              placeholder="0"
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => onPrice(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-end text-lg font-semibold tabular-nums text-content outline-none placeholder:text-content-tertiary"
            />
            <span className="shrink-0 text-xs font-semibold text-content-tertiary">{quote}</span>
          </div>
          {boardPrice && (
            <span className="mt-1 block text-[0.6875rem] text-content-tertiary">
              {t('remittance.second.board')} <span className="ltr-content tabular-nums">{boardPrice}</span>
            </span>
          )}
        </label>
      </div>

      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl bg-surface px-3 py-2 ring-1 ring-border-subtle">
          <dt className="text-[0.6875rem] text-content-tertiary">{t('remittance.second.comesTo')}</dt>
          <dd className="font-semibold tabular-nums text-content ltr-content">
            {converted ?? '—'} {remittanceCurrency}
          </dd>
        </div>
        <div className={cn('rounded-xl px-3 py-2 ring-1', tooMuch ? 'bg-danger-subtle ring-danger/30' : 'bg-surface ring-border-subtle')}>
          <dt className="text-[0.6875rem] text-content-tertiary">{t('remittance.second.rest', { currency: remittanceCurrency })}</dt>
          <dd className={cn('font-semibold tabular-nums ltr-content', tooMuch ? 'text-danger-text' : 'text-content')}>
            {rest ?? '—'} {remittanceCurrency}
          </dd>
        </div>
      </dl>
      {tooMuch && (
        <p role="alert" className="text-sm text-danger-text">
          {t('remittance.second.tooMuch')}
        </p>
      )}
      {profit && (
        <p className={cn('text-xs', profit.negative ? 'text-danger-text' : 'text-content-secondary')}>
          {t('remittance.second.profit')} <span className="font-semibold tabular-nums ltr-content">{profit.text}</span>
        </p>
      )}
    </div>
  );
}

/** One way the customer paid, as the summary lists it. */
export interface PaymentLine {
  amount: string;
  currency: string;
  /** Notes, or a transfer into this account. */
  account: string | null;
  /** What it came to in the remittance's money, when paid in other money. */
  comesTo?: string;
}

/**
 * How the customer paid, line by line, and that it adds up to the remittance:
 * the figure the teller reads back to the customer before recording it.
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
              <span className="truncate">{line.account ? `${t('remittance.second.transfer')} · ${line.account}` : t('remittance.second.cash')}</span>
            </span>
            <span className="text-end">
              <span className="block font-semibold tabular-nums text-content ltr-content">
                {line.amount} {line.currency}
              </span>
              {line.comesTo && (
                <span className="block text-[0.6875rem] tabular-nums text-content-tertiary ltr-content">
                  = {line.comesTo} {currency}
                </span>
              )}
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
 * The remittance's own money beside the other: what is left of the sum to pay
 * in it, and how — notes or a transfer — laid out as the other money's panel is.
 */
export function OwnCurrencyPanel({
  currency,
  amount,
  byTransfer,
  onByTransfer,
  channel,
  onChannel,
  channels,
}: {
  currency: string;
  /** What is left to pay in it, formatted; null until the sum and the other money are known. */
  amount: string | null;
  byTransfer: boolean;
  onByTransfer: (next: boolean) => void;
  channel: string;
  onChannel: (next: string) => void;
  channels: string[];
}) {
  const { t } = useLocale();
  return (
    <div className="space-y-3 rounded-2xl bg-surface-sunken p-3 ring-1 ring-border-subtle">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-content">{t('remittance.second.firstTitle', { currency })}</span>
        <span className="font-semibold tabular-nums text-content ltr-content">
          {amount ?? '—'} {currency}
        </span>
      </div>
      <MethodChoice byTransfer={byTransfer} onByTransfer={onByTransfer} channel={channel} onChannel={onChannel} channels={channels} />
    </div>
  );
}
