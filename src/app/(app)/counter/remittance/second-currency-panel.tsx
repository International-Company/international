'use client';

import { ArrowLeftRight, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { cn } from '@/ui/utils';

/**
 * Part of a remittance handed over in other money: which money, how much of it,
 * and the price agreed for it at the counter — then what it comes to in the
 * remittance's money and what is left to pay in it. Only shows; the figures are
 * worked out by the remittance screen, which sends them.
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
          {t('remittance.second.title')}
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
      <p className="text-[0.6875rem] text-content-tertiary">{t('remittance.second.hint')}</p>
    </div>
  );
}
