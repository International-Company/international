'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button, Skeleton } from '@/ui/primitives';
import { ConfirmDialog, useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import {
  BASE_NAMES,
  BASES,
  convert,
  figure,
  fmt,
  inverseOf,
  LOCAL,
  methodServes,
  plain,
  quote,
  quoteText,
  rateFor,
  upsideDown,
  type Base,
  type Direction,
  type Method,
} from '@/modules/remit-info/remit-info';
import type { InfoCountry } from '@/modules/remit-info/remit-info.service';
import { Flag } from '../flag';
import { ago, isStale } from '../remit-info-grid';
import { CountryEditor, type Section } from './country-editor';

/**
 * One country of the remittance desk's sheet: the calculator first — the
 * question the teller arrives with is "how much" — then the rates against each
 * currency, the ways of sending and receiving, and what to know.
 */
export function CountryView({ code, manager }: { code: string; manager: boolean }) {
  const { t } = useLocale();
  const toast = useToast();
  const router = useRouter();
  const [country, setCountry] = useState<InfoCountry | null | undefined>(undefined);
  const [editing, setEditing] = useState<Section | null>(null);
  const [removing, setRemoving] = useState(false);

  const failure = useCallback(
    (cause: unknown) =>
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      ),
    [toast, t],
  );

  useEffect(() => {
    api
      .get<InfoCountry>(`/api/remit-info/${code}`)
      .then(setCountry)
      .catch(() => setCountry(null));
  }, [code]);

  const patch = async (body: Record<string, unknown>, done?: string) => {
    try {
      const next = await api.patch<InfoCountry>(`/api/remit-info/${code}`, body);
      setCountry(next);
      if (done) toast.success(done);
      return true;
    } catch (cause) {
      failure(cause);
      return false;
    }
  };

  if (country === undefined) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20 rounded-lg" />
        <div className="grid gap-5 lg:grid-cols-2">
          <Skeleton className="h-80 rounded-lg" />
          <Skeleton className="h-80 rounded-lg" />
        </div>
      </div>
    );
  }

  if (country === null) {
    return (
      <div className="space-y-3 py-16 text-center">
        <div className="text-base font-semibold text-content">هذه الدولة ليست في القائمة</div>
        <Link href="/counter/remit-info" className="text-sm text-primary-text hover:underline">
          العودة إلى استعلام الحوالات
        </Link>
      </div>
    );
  }

  const stale = isStale(country);

  return (
    <div className="space-y-6">
      <div className="space-y-3 border-b border-border-subtle pb-4">
        <Link href="/counter/remit-info" className="text-xs text-content-tertiary hover:text-content">
          استعلام الحوالات ‹ {country.nameAr}
        </Link>
        <div className="flex flex-wrap items-center gap-4">
          <Flag code={country.code} className="h-9 w-14 shrink-0" />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold text-content">
              {country.nameAr}
              {!country.active && <span className="ms-2 text-xs font-normal text-content-tertiary">(مخفية عن التلر)</span>}
            </h1>
            <div className="mt-0.5 text-sm text-content-secondary">
              {country.nameEn} · {country.currencyAr} ({country.currency}) ·{' '}
              <span className={cn(stale && 'text-warning-text')}>آخر تحديث للأسعار {ago(country.ratesAt)}</span>
              {country.byName && <span className="text-content-tertiary"> — {country.byName}</span>}
            </div>
          </div>
          {manager && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => setEditing('rates')}>تعديل الأسعار</Button>
              <Button size="sm" variant="secondary" onClick={() => setEditing('methods')}>تعديل الطرق</Button>
              <Button size="sm" variant="secondary" onClick={() => setEditing('info')}>المعلومات</Button>
              <span className="mx-1 h-5 w-px bg-border-subtle" />
              <TextAction onClick={() => void patch({ pinned: !country.pinned }, country.pinned ? 'أُلغي التثبيت' : 'ثُبّتت في أول القائمة')}>
                {country.pinned ? 'إلغاء التثبيت' : 'تثبيت'}
              </TextAction>
              <TextAction onClick={() => void patch({ active: !country.active }, country.active ? 'أُخفيت عن التلر' : 'ظاهرة للتلر')}>
                {country.active ? 'إخفاء' : 'إظهار'}
              </TextAction>
              <TextAction danger onClick={() => setRemoving(true)}>حذف</TextAction>
            </div>
          )}
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <CalculatorCard country={country} />
        <div className="space-y-6">
          <RatesCard country={country} />
          {country.notes.trim() && (
            <Panel title="ملاحظات للتلر">
              <p className="whitespace-pre-wrap border-s-2 border-warning ps-3 text-sm leading-relaxed text-content">{country.notes}</p>
            </Panel>
          )}
        </div>
      </div>

      <MethodsTable country={country} manager={manager} />

      {manager && editing && (
        <CountryEditor
          country={country}
          section={editing}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            const saved = await patch(body, 'حُفظ');
            if (saved) setEditing(null);
          }}
        />
      )}

      <ConfirmDialog
        open={removing}
        onClose={() => setRemoving(false)}
        onConfirm={async () => {
          try {
            await api.delete(`/api/remit-info/${code}`);
            router.push('/counter/remit-info');
          } catch (cause) {
            failure(cause);
          }
        }}
        title={`حذف ${country.nameAr}؟`}
        message="تُحذف الدولة بأسعارها وطرقها وملاحظاتها من استعلام الحوالات. لا يمس هذا أي حركة."
        cancelLabel="إلغاء"
        confirmLabel="حذف"
        tone="danger"
      />
    </div>
  );
}

function TextAction({ onClick, danger, children }: { onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('px-1 text-xs hover:underline', danger ? 'text-danger-text' : 'text-content-secondary')}
    >
      {children}
    </button>
  );
}

function Panel({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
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
function CalculatorCard({ country }: { country: InfoCountry }) {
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
    <Panel title="الحاسبة">
      <div className="space-y-4">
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

/** The rates against every currency, each with its inverse. */
function RatesCard({ country }: { country: InfoCountry }) {
  const rows = BASES.filter((base) => figure(country.rates[base].send) || figure(country.rates[base].receive));
  return (
    <Panel title="أسعار التصريف">
      {rows.length === 0 ? (
        <p className="py-4 text-center text-sm text-content-tertiary">لا أسعار بعد.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-xs text-content-tertiary">
            <tr className="border-b border-border-subtle">
              <th className="pb-2 text-start font-normal">العملة</th>
              <th className="pb-2 text-start font-normal">إرسال</th>
              <th className="pb-2 text-start font-normal">استقبال</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {rows.map((base) => {
              const pair = country.rates[base];
              return (
                <tr key={base}>
                  <td className="py-2.5 text-content">
                    1 {BASE_NAMES[base]}
                    {upsideDown(pair) && <div className="text-[11px] text-warning-text">الإرسال أعلى من الاستقبال</div>}
                  </td>
                  <RateTd value={pair.send} base={base} currency={country.currency} />
                  <RateTd value={pair.receive} base={base} currency={country.currency} />
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function RateTd({ value, base, currency }: { value: string; base: Base; currency: string }) {
  const inverse = inverseOf(value);
  return (
    <td className="py-2.5">
      {inverse ? (
        <>
          <div className="font-mono font-semibold text-content">
            {value} <span className="text-xs font-normal text-content-tertiary">{currency}</span>
          </div>
          <div dir="ltr" className="text-right font-mono text-[11px] text-content-tertiary">
            1 {currency} = {inverse} {base}
          </div>
        </>
      ) : (
        <span className="text-content-tertiary">—</span>
      )}
    </td>
  );
}

/** Each way of sending and receiving, one row each, as the teller reads them at the counter. */
function MethodsTable({ country, manager }: { country: InfoCountry; manager: boolean }) {
  const methods = manager ? country.methods : country.methods.filter((method) => method.active);
  const unitOf = (code: string) => (code === LOCAL ? country.currencyAr : BASE_NAMES[code as Base] ?? code);

  return (
    <Panel title="طرق الإرسال والاستقبال">
      {methods.length === 0 ? (
        <p className="py-4 text-center text-sm text-content-tertiary">لا طرق مسجّلة لهذه الدولة بعد.</p>
      ) : (
        <div className="-mx-4 -my-4 overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-surface-sunken text-xs text-content-tertiary">
              <tr>
                {['الطريقة', 'الاتجاه', 'العمولة', 'الحدود', 'مدة الوصول', 'المطلوب من الزبون', 'ملاحظات'].map((h) => (
                  <th key={h} className="px-4 py-2 text-start font-normal">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle align-top">
              {methods.map((method) => {
                const fee = figure(method.fee);
                const min = figure(method.min);
                const max = figure(method.max);
                const feeInShekels =
                  fee !== null && method.feeKind === 'FLAT' && method.feeCurrency !== 'ILS'
                    ? convert(fee, method.feeCurrency, 'ILS', country.rates, 'SEND')
                    : null;
                const way = method.way === 'BOTH' ? 'إرسال واستقبال' : method.way === 'SEND' ? 'إرسال' : 'استقبال';
                return (
                  <tr key={method.id} className={cn(!method.active && 'text-content-tertiary')}>
                    <td className="px-4 py-3 font-semibold text-content">
                      {method.name}
                      {!method.active && <div className="text-[11px] font-normal text-danger-text">متوقفة</div>}
                    </td>
                    <td className="px-4 py-3 text-content-secondary">{way}</td>
                    <td className="px-4 py-3 font-mono text-content">
                      {fee === null ? '—' : method.feeKind === 'PERCENT' ? `${method.fee}%` : `${fmt(fee)} ${unitOf(method.feeCurrency)}`}
                      {feeInShekels !== null && <div className="text-[11px] text-content-tertiary">≈ {fmt(feeInShekels)} شيكل</div>}
                    </td>
                    <td className="px-4 py-3 font-mono text-content">
                      {min === null && max === null ? '—' : (
                        <>
                          {min !== null && <div>من {fmt(min)}</div>}
                          {max !== null && <div>إلى {fmt(max)}</div>}
                          <div className="text-[11px] text-content-tertiary">{unitOf(method.limitCurrency)}</div>
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3 text-content">{method.duration || '—'}</td>
                    <td className="whitespace-pre-wrap px-4 py-3 text-content">{method.requirements || '—'}</td>
                    <td className="whitespace-pre-wrap px-4 py-3 text-content-secondary">{method.notes || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
