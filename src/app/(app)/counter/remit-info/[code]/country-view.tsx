'use client';

import { useCallback, useEffect, useState } from 'react';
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
  ratesFor,
  upsideDown,
  type Base,
  type Method,
} from '@/modules/remit-info/remit-info';
import type { InfoCountry } from '@/modules/remit-info/remit-info.service';
import { Flag } from '../flag';
import { ago, isStale, rememberCountry } from '../remit-info-grid';
import { CountryEditor, type Section } from './country-editor';
import { CalculatorCard, Panel } from '../calculator';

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
      .then((found) => {
        setCountry(found);
        rememberCountry(found.code);
      })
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
            <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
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

      <div className="grid items-start gap-6 md:grid-cols-2">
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
          <div dir="ltr" className="hidden text-right font-mono text-[11px] text-content-tertiary sm:block">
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

  /** One method's facts as words, the same on the phone's card and the wide table's row. */
  const factsOf = (method: Method) => {
    const fee = figure(method.fee);
    const min = figure(method.min);
    const max = figure(method.max);
    const feeInShekels =
      fee !== null && method.feeKind === 'FLAT' && method.feeCurrency !== 'ILS'
        ? convert(fee, method.feeCurrency, 'ILS', ratesFor(country.rates, country.currency), 'SEND')
        : null;
    return {
      way: method.way === 'BOTH' ? 'إرسال واستقبال' : method.way === 'SEND' ? 'إرسال' : 'استقبال',
      fee: fee === null ? '—' : method.feeKind === 'PERCENT' ? `${method.fee}%` : `${fmt(fee)} ${unitOf(method.feeCurrency)}`,
      feeInShekels: feeInShekels === null ? null : `≈ ${fmt(feeInShekels)} شيكل`,
      limits:
        min === null && max === null
          ? '—'
          : [min !== null && `من ${fmt(min)}`, max !== null && `إلى ${fmt(max)}`].filter(Boolean).join(' ') +
            ` ${unitOf(method.limitCurrency)}`,
    };
  };

  return (
    <Panel title="طرق الإرسال والاستقبال">
      {methods.length === 0 ? (
        <p className="py-4 text-center text-sm text-content-tertiary">لا طرق مسجّلة لهذه الدولة بعد.</p>
      ) : (
        <>
          {/* A phone: a card each, the facts one under the other. */}
          <div className="-mx-4 -my-4 divide-y divide-border-subtle md:hidden">
            {methods.map((method) => {
              const facts = factsOf(method);
              return (
                <div key={method.id} className={cn('space-y-2 px-4 py-3', !method.active && 'opacity-60')}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold text-content">{method.name}</span>
                    <span className={cn('shrink-0 text-xs', method.active ? 'text-content-tertiary' : 'text-danger-text')}>
                      {method.active ? facts.way : 'متوقفة'}
                    </span>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
                    <MethodFact label="العمولة" value={facts.fee} hint={facts.feeInShekels} />
                    <MethodFact label="الحدود" value={facts.limits} />
                    {method.duration && <MethodFact label="مدة الوصول" value={method.duration} />}
                    {method.requirements && <MethodFact label="المطلوب من الزبون" value={method.requirements} wide />}
                    {method.notes && <MethodFact label="ملاحظات" value={method.notes} wide />}
                  </dl>
                </div>
              );
            })}
          </div>

          {/* Wider: one table, a row each. */}
          <div className="-mx-4 -my-4 hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead className="bg-surface-sunken text-xs text-content-tertiary">
                <tr>
                  {['الطريقة', 'الاتجاه', 'العمولة', 'الحدود', 'مدة الوصول', 'المطلوب من الزبون', 'ملاحظات'].map((h) => (
                    <th key={h} className="px-4 py-2 text-start font-normal">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle align-top">
                {methods.map((method) => {
                  const facts = factsOf(method);
                  return (
                    <tr key={method.id} className={cn(!method.active && 'text-content-tertiary')}>
                      <td className="px-4 py-3 font-semibold text-content">
                        {method.name}
                        {!method.active && <div className="text-[11px] font-normal text-danger-text">متوقفة</div>}
                      </td>
                      <td className="px-4 py-3 text-content-secondary">{facts.way}</td>
                      <td className="px-4 py-3 tabular-nums text-content">
                        {facts.fee}
                        {facts.feeInShekels && <div className="text-[11px] text-content-tertiary">{facts.feeInShekels}</div>}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-content">{facts.limits}</td>
                      <td className="px-4 py-3 text-content">{method.duration || '—'}</td>
                      <td className="whitespace-pre-wrap px-4 py-3 text-content">{method.requirements || '—'}</td>
                      <td className="whitespace-pre-wrap px-4 py-3 text-content-secondary">{method.notes || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Panel>
  );
}

function MethodFact({ label, value, hint, wide }: { label: string; value: string; hint?: string | null; wide?: boolean }) {
  return (
    <div className={cn('min-w-0', wide && 'col-span-2')}>
      <dt className="text-[11px] text-content-tertiary">{label}</dt>
      <dd className="whitespace-pre-wrap tabular-nums text-content">
        {value}
        {hint && <span className="ms-1 text-[11px] text-content-tertiary">{hint}</span>}
      </dd>
    </div>
  );
}
