'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowDownUp, ChevronDown } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { DropdownMenu, useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import {
  BASE_NAMES,
  BASE_SYMBOLS,
  BASES,
  figure,
  fmt,
  methodServes,
  plain,
  quote,
  quoteText,
  rateFor,
  ratesFor,
  type Base,
  type Direction,
  type Method,
} from '@/modules/remit-info/remit-info';
import type { InfoCountry } from '@/modules/remit-info/remit-info.service';
import { Flag } from './flag';

export function Panel({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-border-subtle bg-surface">
      <div className="flex items-center justify-between border-b border-border-subtle px-4 py-2.5">
        <h2 className="text-sm font-semibold text-content">{title}</h2>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

const QUICK = ['100', '200', '500', '1000', '2000', '5000'];

/**
 * The bases a country can be quoted in: those priced this way round, less its
 * own currency — Jordan in dinars against the dinar is one for one, not a price.
 */
function basesFor(country: InfoCountry, direction: Direction): Base[] {
  return BASES.filter((base) => base !== country.currency && rateFor(country.rates, base, direction) !== null);
}

/** How large a figure can be drawn without running out of row. */
function amountSize(text: string, hero: boolean): string {
  if (text.length > 12) return hero ? 'text-2xl' : 'text-xl';
  if (text.length > 9) return hero ? 'text-3xl' : 'text-2xl';
  return hero ? 'text-4xl' : 'text-3xl';
}

/**
 * The calculator, laid out as the exchange machine is: which way round on top,
 * then one card with the two amounts and the swap on the seam between them —
 * what the customer hands over above, what comes out below — the rate on one
 * line under it, then the method, what the customer pays in the end, and the
 * sums the teller reaches for most.
 *
 * SEND: the customer pays here in a base; the beneficiary is paid there.
 * RECEIVE: a remittance arrives there; the customer is paid here, less the fee.
 */
export function CalculatorCard({
  country,
  title = 'الحاسبة',
  picker,
}: {
  country: InfoCountry;
  title?: string;
  /** What goes above the switches: the country chooser on the main page. */
  picker?: React.ReactNode;
}) {
  const toast = useToast();
  // The arithmetic's rates: the country's own currency, if a base, one for one.
  const rates = useMemo(() => ratesFor(country.rates, country.currency), [country.rates, country.currency]);
  const [direction, setDirection] = useState<Direction>('SEND');
  const priced = useMemo(() => basesFor(country, direction), [country, direction]);
  const [base, setBase] = useState<Base>('ILS');
  const methods = useMemo(
    () => country.methods.filter((method) => method.active && methodServes(method, direction)),
    [country.methods, direction],
  );
  const [methodId, setMethodId] = useState<string>('');
  /** Which field was typed: the base currency's or the country's. */
  const [side, setSide] = useState<'BASE' | 'LOCAL'>('BASE');
  const [typed, setTyped] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!priced.includes(base) && priced[0]) setBase(priced[0]);
  }, [priced, base]);
  useEffect(() => {
    if (!methods.some((method) => method.id === methodId)) setMethodId(methods[0]?.id ?? '');
  }, [methods, methodId]);

  const method: Method | null = methods.find((m) => m.id === methodId) ?? null;
  const amount = figure(typed);
  const result =
    amount !== null && priced.includes(base) ? quote({ rates, method, direction, base, amount, side }) : null;

  // The side worked out reads grouped, as the machine shows it; the side typed is left as typed.
  const shown = (value: bigint | undefined) => (value === undefined ? '' : fmt(value));
  const baseValue = side === 'BASE' ? typed : shown(result?.baseAmount);
  const localValue = side === 'LOCAL' ? typed : shown(result?.localAmount);

  const elsewhere =
    result && priced.length > 1
      ? priced
          .filter((b) => b !== base)
          .map((b) => ({ base: b, value: quote({ rates, method, direction, base: b, amount: result.localAmount, side: 'LOCAL' }) }))
          .filter((row) => row.value !== null)
      : [];

  /** Turning the deal round keeps the sum on the side the country's currency is. */
  const turn = (next: Direction) => {
    if (next === direction) return;
    if (result) {
      setSide('LOCAL');
      setTyped(plain(result.localAmount, 2));
    }
    setDirection(next);
  };

  /** A quote with a problem is not one to hand a customer: no total, or a limit broken. */
  const copyable = result !== null && result.total > 0n && result.warnings.length === 0;

  const copy = async () => {
    if (!result || !copyable) return;
    try {
      await navigator.clipboard.writeText(quoteText(result, country, method));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('تعذّر النسخ');
    }
  };

  const basePill = (
    <DropdownMenu
      align="start"
      trigger={(props) => (
        <button
          {...props}
          type="button"
          className="flex shrink-0 items-center gap-2 rounded-full bg-surface py-1.5 pe-2 ps-1.5 shadow-[var(--shadow-sm)] ring-1 ring-border-subtle transition-all hover:ring-primary active:scale-95"
        >
          <span className="flex size-8 items-center justify-center rounded-full bg-surface-sunken text-sm font-semibold text-content-secondary">
            {BASE_SYMBOLS[base]}
          </span>
          <span className="font-semibold text-content">{base}</span>
          <ChevronDown className="size-4 text-content-tertiary" />
        </button>
      )}
    >
      {(close) => (
        <div className="py-1">
          {priced.map((option) => (
            <button
              key={option}
              type="button"
              role="menuitem"
              onClick={() => {
                setBase(option);
                close();
              }}
              className={cn('flex w-full items-center gap-3 px-3 py-2 text-start hover:bg-surface-hover', option === base && 'bg-primary-subtle')}
            >
              <span className="flex size-7 items-center justify-center rounded-full bg-surface-sunken text-xs font-semibold text-content-secondary">
                {BASE_SYMBOLS[option]}
              </span>
              <span>
                <span className="block text-sm font-semibold text-content">{option}</span>
                <span className="block text-xs text-content-tertiary">{BASE_NAMES[option]}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </DropdownMenu>
  );

  const localPill = (
    <span className="flex shrink-0 items-center gap-2 rounded-full bg-surface py-1.5 pe-3 ps-1.5 shadow-[var(--shadow-sm)] ring-1 ring-border-subtle">
      <Flag code={country.code} className="size-8 rounded-full" />
      <span className="font-semibold text-content">{country.currency}</span>
    </span>
  );

  const baseRow = (hero: boolean, label: string, readOnly?: boolean) => (
    <AmountRow
      label={label}
      pill={basePill}
      value={direction === 'RECEIVE' && hero ? (result && result.total <= 0n ? '0' : shown(result?.total)) : baseValue}
      active={side === 'BASE' && !readOnly}
      hero={hero}
      readOnly={readOnly}
      onType={(value) => {
        setSide('BASE');
        setTyped(value);
      }}
    />
  );
  const localRow = (hero: boolean, label: string) => (
    <AmountRow
      label={label}
      pill={localPill}
      value={localValue}
      active={side === 'LOCAL'}
      hero={hero}
      onType={(value) => {
        setSide('LOCAL');
        setTyped(value);
      }}
    />
  );

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-content">{title}</h2>
      </div>
      {picker}

      {/* Which way round: the first thing the customer says. */}
      <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-2xl bg-surface-sunken p-1 ring-1 ring-border-subtle">
        {(['SEND', 'RECEIVE'] as const).map((way) => {
          const active = direction === way;
          return (
            <button
              key={way}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => turn(way)}
              className={cn(
                'flex h-12 min-w-0 flex-col items-center justify-center rounded-xl px-1 text-sm font-semibold transition-all',
                active
                  ? way === 'SEND'
                    ? 'bg-primary text-white shadow-[var(--shadow-sm)]'
                    : 'bg-success text-white shadow-[var(--shadow-sm)]'
                  : 'text-content-secondary hover:bg-surface hover:text-content',
              )}
            >
              <span className="max-w-full truncate">{way === 'SEND' ? `إرسال إلى ${country.nameAr}` : `استقبال من ${country.nameAr}`}</span>
              <span className={cn('max-w-full truncate text-[11px] font-medium', active ? 'text-white/80' : 'text-content-tertiary')}>
                {way === 'SEND' ? `المستفيد يستلم ${country.currency}` : `حوالة بـ${country.currency}`}
              </span>
            </button>
          );
        })}
      </div>

      {priced.length === 0 ? (
        <div className="rounded-3xl bg-surface-sunken p-8 text-center text-sm text-content-tertiary">
          لا سعر {direction === 'SEND' ? 'إرسال' : 'استقبال'} لهذه الدولة بعد.
        </div>
      ) : (
        <>
          <div className="rounded-3xl bg-surface p-2 shadow-[var(--shadow-lg)] ring-1 ring-border-subtle">
            {direction === 'SEND' ? baseRow(false, 'الزبون يدفع (قبل العمولة)') : localRow(false, 'قيمة الحوالة الواردة')}

            {/* The swap on the seam turns the deal round. */}
            <div className="relative z-10 h-0">
              <div className="absolute inset-x-0 top-0 flex -translate-y-1/2 justify-center">
                <button
                  type="button"
                  onClick={() => turn(direction === 'SEND' ? 'RECEIVE' : 'SEND')}
                  aria-label="عكس الاتجاه"
                  className="flex size-11 items-center justify-center rounded-full bg-surface text-content-secondary shadow-[var(--shadow-md)] ring-4 ring-surface transition-all hover:text-primary-text active:scale-90"
                >
                  <ArrowDownUp className="size-5" />
                </button>
              </div>
            </div>

            {direction === 'SEND' ? localRow(true, 'يستلم المستفيد') : baseRow(true, 'يستلم الزبون (بعد العمولة)', true)}
          </div>

          {/* The rate, as one line. */}
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-success" />
              <span className="text-content-secondary">{direction === 'SEND' ? 'سعر الإرسال' : 'سعر الاستقبال'}</span>
              <b dir="ltr" className="tabular-nums text-content">
                1 {base} = {country.rates[base][direction === 'SEND' ? 'send' : 'receive']} {country.currency}
              </b>
            </span>
            {result && (
              <span className="text-content-secondary">
                العمولة <b className="tabular-nums text-content">{result.fee > 0n ? `${fmt(result.fee)} ${base}` : 'بلا'}</b>
              </span>
            )}
          </div>

          {methods.length > 0 && (
            <div className="flex flex-col gap-2 rounded-2xl bg-surface px-4 py-3 ring-1 ring-border-subtle sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <span className="shrink-0 text-sm text-content-secondary">الطريقة</span>
              <div className="flex flex-wrap gap-1 rounded-2xl bg-surface-sunken p-1 sm:justify-end sm:rounded-full">
                {methods.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMethodId(m.id)}
                    className={cn(
                      'h-9 flex-1 rounded-full px-3.5 text-sm transition-all sm:flex-none',
                      methodId === m.id ? 'bg-surface font-semibold text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
                    )}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {result && (
            <div
              className={cn(
                'flex items-center justify-between gap-3 rounded-2xl px-4 py-3 ring-1',
                direction === 'SEND' ? 'bg-primary-subtle ring-primary/20' : 'bg-success-subtle ring-success/20',
              )}
            >
              <div>
                <div className="text-sm font-semibold text-content">{direction === 'SEND' ? 'المطلوب من الزبون' : 'يُسلَّم للزبون'}</div>
                <div className="text-xs text-content-tertiary">
                  {direction === 'SEND'
                    ? `${fmt(result.baseAmount)} + عمولة ${fmt(result.fee)}`
                    : `${fmt(result.baseAmount)} − عمولة ${fmt(result.fee)}`}
                  {method?.duration && ` · ${method.duration}`}
                </div>
              </div>
              <div className="shrink-0 text-end">
                <span className="text-2xl font-bold tabular-nums text-content">{fmt(result.total)}</span>{' '}
                <span className="text-sm font-semibold text-content-secondary">{base}</span>
              </div>
            </div>
          )}

          {result && result.warnings.length > 0 && (
            <div className="space-y-1 rounded-2xl bg-danger-subtle px-4 py-3 text-sm text-danger-text ring-1 ring-danger/20">
              {result.warnings.map((warning) => (
                <div key={warning}>{warning}</div>
              ))}
            </div>
          )}

          {/* The sums reached for most, in the currency of the field last typed. */}
          <div className="grid grid-cols-3 gap-2">
            {QUICK.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  // Receiving, the sum typed is the remittance's own.
                  if (direction === 'RECEIVE') setSide('LOCAL');
                  setTyped(value);
                }}
                className={cn(
                  'h-11 rounded-full bg-surface-sunken text-sm font-semibold tabular-nums text-content-secondary ring-1 ring-border-subtle transition-all hover:bg-surface hover:text-content active:scale-95',
                  typed === value && 'bg-surface text-content ring-primary',
                )}
              >
                {Number(value).toLocaleString('en')}
              </button>
            ))}
          </div>

          {result && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-content-tertiary">
                {elsewhere.length > 0 && 'بالعملات الأخرى: '}
                {elsewhere.map((row, i) => (
                  <span key={row.base}>
                    {i > 0 && ' · '}
                    <span dir="ltr" className="font-semibold tabular-nums text-content-secondary">
                      {fmt(row.value!.total)} {row.base}
                    </span>
                  </span>
                ))}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={!copyable}
                title={copyable ? undefined : 'صحّح المبلغ أولاً: فيه تنبيه'}
                onClick={() => void copy()}
              >
                {copied ? 'تم النسخ' : 'نسخ للزبون'}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** One side of the card: its label, the currency pill, and the figure, as on the machine. */
function AmountRow({
  label,
  pill,
  value,
  active,
  hero,
  readOnly,
  onType,
}: {
  label: string;
  pill: React.ReactNode;
  value: string;
  active: boolean;
  hero?: boolean;
  readOnly?: boolean;
  onType: (value: string) => void;
}) {
  return (
    <div
      className={cn(
        'rounded-[1.35rem] px-3 transition-colors duration-150 sm:px-4',
        hero ? 'py-6' : 'py-5',
        active ? 'bg-primary-subtle' : 'bg-surface-sunken',
      )}
    >
      <span className="text-xs font-medium text-content-secondary">{label}</span>
      <div className="mt-3 flex items-center gap-2 sm:gap-3">
        {pill}
        <input
          type="text"
          dir="ltr"
          inputMode="decimal"
          autoComplete="off"
          // Sizes itself and never drops below 16px, as the machine's fields do.
          data-zoom-safe=""
          aria-label={label}
          value={value}
          placeholder="0"
          readOnly={readOnly}
          onChange={(event) => onType(event.target.value)}
          className={cn(
            'w-0 min-w-0 flex-1 bg-transparent text-end tabular-nums tracking-tight outline-none placeholder:text-content-tertiary',
            hero ? 'font-bold text-primary-text' : 'font-semibold text-content',
            amountSize(value || '0', Boolean(hero)),
          )}
        />
      </div>
    </div>
  );
}
