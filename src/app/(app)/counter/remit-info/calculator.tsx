'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import {
  BASE_NAMES,
  BASES,
  figure,
  fmt,
  methodServes,
  plain,
  quote,
  quoteText,
  rateFor,
  type Base,
  type Direction,
  type Method,
} from '@/modules/remit-info/remit-info';
import type { InfoCountry } from '@/modules/remit-info/remit-info.service';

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

/** A two-way switch drawn as plain segments. */
function Segments<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { key: T; label: string; disabled?: boolean }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="inline-flex rounded-md border border-border-base text-sm">
      {options.map((option, i) => (
        <button
          key={option.key}
          type="button"
          disabled={option.disabled}
          onClick={() => onChange(option.key)}
          className={cn(
            'h-8 px-3 transition-colors disabled:cursor-not-allowed disabled:text-content-tertiary/50',
            i > 0 && 'border-s border-border-base',
            value === option.key ? 'bg-content font-semibold text-surface' : 'text-content-secondary hover:bg-surface-hover',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The calculator: either side can be typed — what the customer pays or what
 * arrives — and the other follows, with the method's fee, its limits checked,
 * and the same sum in the other currencies alongside.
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
  const [direction, setDirection] = useState<Direction>('SEND');
  const priced = useMemo(
    () => BASES.filter((base) => rateFor(country.rates, base, direction) !== null),
    [country.rates, direction],
  );
  const [base, setBase] = useState<Base>('ILS');
  const methods = useMemo(
    () => country.methods.filter((method) => method.active && methodServes(method, direction)),
    [country.methods, direction],
  );
  const [methodId, setMethodId] = useState<string>('');
  const [side, setSide] = useState<'BASE' | 'LOCAL'>('BASE');
  const [typed, setTyped] = useState('');
  const [copied, setCopied] = useState(false);

  // The base stays one that is priced this way round; the method one that serves it.
  useEffect(() => {
    if (!priced.includes(base) && priced[0]) setBase(priced[0]);
  }, [priced, base]);
  useEffect(() => {
    if (!methods.some((method) => method.id === methodId)) setMethodId(methods[0]?.id ?? '');
  }, [methods, methodId]);

  const method: Method | null = methods.find((m) => m.id === methodId) ?? null;
  const amount = figure(typed);
  const result =
    amount !== null && priced.includes(base)
      ? quote({ rates: country.rates, method, direction, base, amount, side })
      : null;

  const other = (value: bigint | undefined) => (value === undefined ? '' : plain(value, 2));
  const baseValue = side === 'BASE' ? typed : other(result?.baseAmount);
  const localValue = side === 'LOCAL' ? typed : other(result?.localAmount);

  /** The same sum in the other currencies priced this way round. */
  const elsewhere =
    result && priced.length > 1
      ? priced
          .filter((b) => b !== base)
          .map((b) => ({ base: b, value: quote({ rates: country.rates, method, direction, base: b, amount: result.localAmount, side: 'LOCAL' }) }))
          .filter((row) => row.value !== null)
      : [];

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(quoteText(result, country, method));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('تعذّر النسخ');
    }
  };

  return (
    <Panel title={title}>
      <div className="space-y-4">
        {picker}
        <div className="flex flex-wrap items-center gap-3">
          <Segments
            value={direction}
            onChange={setDirection}
            options={[
              { key: 'SEND', label: 'إرسال' },
              { key: 'RECEIVE', label: 'استقبال' },
            ]}
          />
          <Segments
            value={base}
            onChange={setBase}
            options={BASES.map((b) => ({ key: b, label: BASE_NAMES[b], disabled: !priced.includes(b) }))}
          />
        </div>

        {priced.length === 0 ? (
          <p className="py-6 text-center text-sm text-content-tertiary">
            لا سعر {direction === 'SEND' ? 'إرسال' : 'استقبال'} لهذه الدولة بعد.
          </p>
        ) : (
          <>
            {methods.length > 0 && (
              <label className="block">
                <span className="mb-1 block text-xs text-content-secondary">الطريقة</span>
                <select
                  value={methodId}
                  onChange={(event) => setMethodId(event.target.value)}
                  className="h-10 w-full rounded-md border border-border-base bg-surface px-2.5 text-sm text-content outline-none focus:border-primary"
                >
                  {methods.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </label>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <AmountInput
                label={direction === 'SEND' ? `يدفع الزبون (${BASE_NAMES[base]})` : `قيمة الحوالة بـ${BASE_NAMES[base]}`}
                suffix={base}
                value={baseValue}
                onChange={(value) => {
                  setSide('BASE');
                  setTyped(value);
                }}
              />
              <AmountInput
                label={direction === 'SEND' ? `يستلم المستفيد (${country.currencyAr})` : `قيمة الحوالة (${country.currencyAr})`}
                suffix={country.currency}
                value={localValue}
                onChange={(value) => {
                  setSide('LOCAL');
                  setTyped(value);
                }}
              />
            </div>

            {result ? (
              <div className="rounded-md border border-border-subtle">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-border-subtle">
                    <Row label="السعر" value={<span dir="ltr">1 {base} = {plain(result.rate, 6)} {country.currency}</span>} />
                    <Row label={direction === 'SEND' ? 'يستلم المستفيد' : 'قيمة الحوالة'} value={`${fmt(result.localAmount)} ${country.currencyAr}`} />
                    <Row label="المبلغ" value={`${fmt(result.baseAmount)} ${BASE_NAMES[base]}`} />
                    <Row label="العمولة" value={result.fee > 0n ? `${fmt(result.fee)} ${BASE_NAMES[base]}` : '—'} />
                    {method?.duration && <Row label="مدة الوصول" value={method.duration} />}
                    <tr className="bg-surface-sunken">
                      <td className="px-3 py-3 font-semibold text-content">
                        {direction === 'SEND' ? 'المطلوب من الزبون' : 'يُسلَّم للزبون'}
                      </td>
                      <td className="px-3 py-3 text-end font-mono text-xl font-bold text-content">
                        {fmt(result.total)} <span className="text-sm font-normal text-content-secondary">{BASE_NAMES[base]}</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
                {(result.warnings.length > 0 || elsewhere.length > 0) && (
                  <div className="space-y-1 border-t border-border-subtle px-3 py-2 text-xs">
                    {result.warnings.map((warning) => (
                      <div key={warning} className="text-danger-text">{warning}</div>
                    ))}
                    {elsewhere.length > 0 && (
                      <div className="text-content-tertiary">
                        بالعملات الأخرى:{' '}
                        {elsewhere.map((row, i) => (
                          <span key={row.base} className="font-mono">
                            {i > 0 && ' · '}
                            {fmt(row.value!.total)} {BASE_NAMES[row.base]}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p className="py-4 text-center text-sm text-content-tertiary">اكتب المبلغ في إحدى الخانتين.</p>
            )}

            {result && (
              <div className="flex justify-end">
                <Button size="sm" variant="secondary" onClick={() => void copy()}>
                  {copied ? 'تم النسخ' : 'نسخ للزبون'}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <tr>
      <td className="px-3 py-2 text-content-secondary">{label}</td>
      <td className="px-3 py-2 text-end font-mono text-content">{value}</td>
    </tr>
  );
}

function AmountInput({
  label,
  suffix,
  value,
  onChange,
}: {
  label: string;
  suffix: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-content-secondary">{label}</span>
      <span className="flex h-11 items-center rounded-md border border-border-base bg-surface px-3 focus-within:border-primary">
        <input
          inputMode="decimal"
          dir="ltr"
          size={1}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="0"
          className="w-full min-w-0 flex-1 bg-transparent font-mono text-base font-semibold text-content outline-none placeholder:text-content-tertiary"
        />
        <span className="ms-2 font-mono text-xs text-content-tertiary">{suffix}</span>
      </span>
    </label>
  );
}

