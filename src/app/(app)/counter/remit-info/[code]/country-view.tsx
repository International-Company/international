'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Calculator,
  Check,
  Clock,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Pencil,
  Pin,
  PinOff,
  Timer,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button, Skeleton } from '@/ui/primitives';
import { ConfirmDialog, useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import {
  BASE_NAMES,
  BASE_SYMBOLS,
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
        <Skeleton className="h-32 rounded-2xl" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </div>
    );
  }

  if (country === null) {
    return (
      <div className="space-y-3 py-16 text-center">
        <div className="text-lg font-bold text-content">هذه الدولة ليست في القائمة</div>
        <Link href="/counter/remit-info" className="text-sm font-bold text-primary-text hover:underline">
          العودة إلى استعلام الحوالات
        </Link>
      </div>
    );
  }

  const stale = isStale(country);

  return (
    <div className="space-y-4">
      {/* The country's head. */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary to-primary-hover p-4 text-white shadow-[var(--shadow-md)] sm:p-5">
        <Link
          href="/counter/remit-info"
          className="mb-3 inline-flex items-center gap-1 text-xs font-bold text-white/80 hover:text-white"
        >
          <ArrowRight className="size-4 rtl:rotate-0 ltr:rotate-180" />
          كل الدول
        </Link>
        <div className="flex flex-wrap items-center gap-4">
          <Flag code={country.code} className="h-14 w-20 shrink-0 ring-2 ring-white/40" />
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-2 text-2xl font-extrabold">
              {country.nameAr}
              {!country.active && (
                <span className="rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-bold">مخفية عن التلر</span>
              )}
            </h1>
            <div className="mt-0.5 text-sm text-white/80">
              {country.nameEn} · {country.currencyAr} <span className="font-mono">{country.currency}</span>
            </div>
            <div className={cn('mt-1 inline-flex items-center gap-1 text-xs', stale ? 'font-bold text-amber-200' : 'text-white/70')}>
              <Clock className="size-3.5" />
              آخر تحديث للأسعار: {ago(country.ratesAt)}
              {country.byName && <span className="text-white/60">· {country.byName}</span>}
            </div>
          </div>
          {manager && (
            <div className="flex flex-wrap gap-1.5">
              <HeadButton icon={<Pencil className="size-3.5" />} onClick={() => setEditing('rates')}>الأسعار</HeadButton>
              <HeadButton icon={<Wallet className="size-3.5" />} onClick={() => setEditing('methods')}>الطرق</HeadButton>
              <HeadButton icon={<FileText className="size-3.5" />} onClick={() => setEditing('info')}>المعلومات</HeadButton>
              <HeadButton
                icon={country.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                onClick={() => void patch({ pinned: !country.pinned }, country.pinned ? 'أُلغي التثبيت' : 'ثُبّتت في أول القائمة')}
              >
                {country.pinned ? 'إلغاء التثبيت' : 'تثبيت'}
              </HeadButton>
              <HeadButton
                icon={country.active ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                onClick={() => void patch({ active: !country.active }, country.active ? 'أُخفيت عن التلر' : 'ظاهرة للتلر')}
              >
                {country.active ? 'إخفاء' : 'إظهار'}
              </HeadButton>
              <HeadButton icon={<Trash2 className="size-3.5" />} onClick={() => setRemoving(true)}>حذف</HeadButton>
            </div>
          )}
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <CalculatorCard country={country} />
        <div className="space-y-4">
          <RatesCard country={country} />
          {country.notes.trim() && (
            <section className="rounded-2xl bg-warning-subtle p-4 ring-1 ring-warning/30">
              <h2 className="mb-1.5 flex items-center gap-1.5 text-sm font-extrabold text-warning-text">
                <AlertTriangle className="size-4" />
                ما يجب أن يعرفه التلر
              </h2>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-content">{country.notes}</p>
            </section>
          )}
        </div>
      </div>

      <MethodsSection country={country} manager={manager} onEdit={() => setEditing('methods')} />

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

function HeadButton({ icon, onClick, children }: { icon: React.ReactNode; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/15 px-2.5 text-xs font-bold text-white ring-1 ring-white/25 hover:bg-white/25"
    >
      {icon}
      {children}
    </button>
  );
}

const QUICK = ['100', '500', '1000', '5000'];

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
    <section className="rounded-2xl bg-surface p-4 shadow-[var(--shadow-sm)] ring-1 ring-border-subtle lg:sticky lg:top-4">
      <h2 className="mb-3 flex items-center gap-2 text-base font-extrabold text-content">
        <Calculator className="size-5 text-primary-text" />
        ماكينة الحساب
      </h2>

      {/* Which way round. */}
      <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-surface-sunken p-1">
        {(['SEND', 'RECEIVE'] as const).map((way) => (
          <button
            key={way}
            type="button"
            onClick={() => setDirection(way)}
            className={cn(
              'inline-flex h-10 items-center justify-center gap-1.5 rounded-lg text-sm font-bold transition-all',
              direction === way
                ? way === 'SEND'
                  ? 'bg-primary text-white shadow-sm'
                  : 'bg-success text-white shadow-sm'
                : 'text-content-tertiary hover:text-content-secondary',
            )}
          >
            {way === 'SEND' ? <ArrowUpRight className="size-4" /> : <ArrowDownLeft className="size-4" />}
            {way === 'SEND' ? `إرسال إلى ${country.nameAr}` : `استقبال من ${country.nameAr}`}
          </button>
        ))}
      </div>

      {priced.length === 0 ? (
        <div className="rounded-xl bg-surface-sunken p-6 text-center text-sm text-content-tertiary">
          لا سعر {direction === 'SEND' ? 'إرسال' : 'استقبال'} لهذه الدولة بعد.
        </div>
      ) : (
        <div className="space-y-3">
          {/* The currency on our side. */}
          <div className="flex flex-wrap gap-1.5">
            {BASES.map((b) => {
              const ok = priced.includes(b);
              return (
                <button
                  key={b}
                  type="button"
                  disabled={!ok}
                  onClick={() => setBase(b)}
                  className={cn(
                    'inline-flex h-9 items-center gap-1 rounded-xl px-3 text-sm font-bold ring-1 transition-colors',
                    base === b
                      ? 'bg-content text-surface ring-content'
                      : ok
                        ? 'bg-surface text-content-secondary ring-border-subtle hover:bg-surface-hover'
                        : 'cursor-not-allowed bg-surface-sunken text-content-tertiary/50 ring-transparent line-through',
                  )}
                >
                  <span className="font-mono">{BASE_SYMBOLS[b]}</span>
                  {BASE_NAMES[b]}
                </button>
              );
            })}
          </div>

          {methods.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {methods.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMethodId(m.id)}
                  className={cn(
                    'inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-bold ring-1 transition-colors',
                    methodId === m.id
                      ? 'bg-primary-subtle text-primary-text ring-primary'
                      : 'bg-surface text-content-secondary ring-border-subtle hover:bg-surface-hover',
                  )}
                >
                  {m.name}
                </button>
              ))}
            </div>
          )}

          {/* Both sides, either typed. */}
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-end">
            <AmountInput
              label={direction === 'SEND' ? `يُرسل الزبون (${BASE_NAMES[base]})` : `يستلم الزبون قبل العمولة (${BASE_NAMES[base]})`}
              suffix={base}
              value={baseValue}
              active={side === 'BASE'}
              onChange={(value) => {
                setSide('BASE');
                setTyped(value);
              }}
            />
            <ArrowLeftRight className="mx-auto mb-3 hidden size-5 text-content-tertiary sm:block" />
            <AmountInput
              label={direction === 'SEND' ? `يستلم المستفيد (${country.currencyAr})` : `قيمة الحوالة (${country.currencyAr})`}
              suffix={country.currency}
              value={localValue}
              active={side === 'LOCAL'}
              onChange={(value) => {
                setSide('LOCAL');
                setTyped(value);
              }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-content-tertiary">سريع:</span>
            {QUICK.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setTyped(value)}
                className="h-7 rounded-lg bg-surface-sunken px-2 font-mono text-xs font-bold text-content-secondary hover:bg-surface-hover"
              >
                {Number(value).toLocaleString('en')} {side === 'BASE' ? BASE_SYMBOLS[base] : country.currency}
              </button>
            ))}
          </div>

          {/* What it comes to. */}
          {result ? (
            <div className={cn('rounded-xl p-4 ring-1', direction === 'SEND' ? 'bg-primary-subtle ring-primary/30' : 'bg-success-subtle ring-success/30')}>
              <div className="text-xs font-bold text-content-secondary">
                {direction === 'SEND' ? 'المطلوب من الزبون' : 'يُسلَّم للزبون'}
              </div>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span className="font-mono text-3xl font-extrabold text-content">{fmt(result.total)}</span>
                <span className="text-sm font-bold text-content-secondary">{BASE_NAMES[base]}</span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                <Line label="السعر" ltr value={`1 ${base} = ${plain(result.rate, 6)} ${country.currency}`} />
                <Line label={direction === 'SEND' ? 'يستلم المستفيد' : 'قيمة الحوالة'} value={`${fmt(result.localAmount)} ${country.currency}`} />
                <Line label="المبلغ" value={`${fmt(result.baseAmount)} ${BASE_NAMES[base]}`} />
                <Line label="العمولة" value={result.fee > 0n ? `${fmt(result.fee)} ${BASE_NAMES[base]}` : 'بلا عمولة'} />
                {method?.duration && <Line label="مدة الوصول" value={method.duration} />}
              </dl>
              {result.warnings.length > 0 && (
                <ul className="mt-3 space-y-1">
                  {result.warnings.map((warning) => (
                    <li key={warning} className="flex items-center gap-1.5 rounded-lg bg-danger-subtle px-2 py-1 text-xs font-bold text-danger-text">
                      <AlertTriangle className="size-3.5 shrink-0" />
                      {warning}
                    </li>
                  ))}
                </ul>
              )}
              {elsewhere.length > 0 && (
                <div className="mt-3 border-t border-border-subtle pt-2 text-[11px] text-content-secondary">
                  بالعملات الأخرى:{' '}
                  {elsewhere.map((row, i) => (
                    <span key={row.base} className="font-mono font-bold">
                      {i > 0 && ' · '}
                      {fmt(row.value!.total)} {BASE_SYMBOLS[row.base]}
                    </span>
                  ))}
                </div>
              )}
              <div className="mt-3 flex justify-end">
                <Button size="sm" variant="secondary" icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={() => void copy()}>
                  {copied ? 'نُسخ' : 'نسخ للزبون'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border-2 border-dashed border-border-subtle p-5 text-center text-sm text-content-tertiary">
              اكتب المبلغ في أي من الخانتين
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function AmountInput({
  label,
  suffix,
  value,
  active,
  onChange,
}: {
  label: string;
  suffix: string;
  value: string;
  active: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-bold text-content-secondary">{label}</span>
      <span
        className={cn(
          'flex h-12 items-center rounded-xl bg-surface-sunken px-3 ring-1 transition-colors focus-within:ring-2 focus-within:ring-primary',
          active ? 'ring-primary/40' : 'ring-border-subtle',
        )}
      >
        <input
          inputMode="decimal"
          dir="ltr"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="0"
          size={1}
          className="w-full min-w-0 flex-1 bg-transparent font-mono text-lg font-bold text-content outline-none placeholder:text-content-tertiary"
        />
        <span className="ms-2 font-mono text-xs font-bold text-content-tertiary">{suffix}</span>
      </span>
    </label>
  );
}

function Line({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-content-tertiary">{label}</dt>
      <dd className="truncate font-mono font-bold text-content">{ltr ? <span dir="ltr">{value}</span> : value}</dd>
    </div>
  );
}

/** The rates against every currency, each with its inverse, and a warning where sending pays more than receiving takes. */
function RatesCard({ country }: { country: InfoCountry }) {
  const rows = BASES.filter((base) => figure(country.rates[base].send) || figure(country.rates[base].receive));
  return (
    <section className="rounded-2xl bg-surface p-4 shadow-[var(--shadow-sm)] ring-1 ring-border-subtle">
      <h2 className="mb-3 text-base font-extrabold text-content">أسعار التصريف</h2>
      {rows.length === 0 ? (
        <div className="rounded-xl bg-surface-sunken p-4 text-center text-sm text-content-tertiary">لا أسعار بعد</div>
      ) : (
        <div className="overflow-hidden rounded-xl ring-1 ring-border-subtle">
          <table className="w-full text-sm">
            <thead className="bg-surface-sunken text-[11px] text-content-tertiary">
              <tr>
                <th className="px-3 py-2 text-start font-bold">مقابل</th>
                <th className="px-3 py-2 text-start font-bold">
                  <span className="inline-flex items-center gap-1 text-primary-text"><ArrowUpRight className="size-3" />إرسال</span>
                </th>
                <th className="px-3 py-2 text-start font-bold">
                  <span className="inline-flex items-center gap-1 text-success-text"><ArrowDownLeft className="size-3" />استقبال</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((base) => {
                const pair = country.rates[base];
                return (
                  <tr key={base} className="border-t border-border-subtle">
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-content">1 {BASE_NAMES[base]}</div>
                      <div className="font-mono text-[10px] text-content-tertiary">{base}</div>
                    </td>
                    <RateTd value={pair.send} base={base} currency={country.currency} />
                    <RateTd value={pair.receive} base={base} currency={country.currency} />
                    {upsideDown(pair) && (
                      <td className="px-1" title="سعر الإرسال أعلى من سعر الاستقبال — راجع الأسعار">
                        <AlertTriangle className="size-4 text-warning-text" />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function RateTd({ value, base, currency }: { value: string; base: Base; currency: string }) {
  const inverse = inverseOf(value);
  return (
    <td className="px-3 py-2.5">
      {inverse ? (
        <>
          <div className="font-mono text-base font-extrabold text-content">
            {value} <span className="text-[10px] font-bold text-content-tertiary">{currency}</span>
          </div>
          <div dir="ltr" className="text-right font-mono text-[10px] text-content-tertiary">
            1 {currency} = {inverse} {base}
          </div>
        </>
      ) : (
        <span className="text-content-tertiary">—</span>
      )}
    </td>
  );
}

/** Each way of sending and receiving, as a card the teller reads at the counter. */
function MethodsSection({ country, manager, onEdit }: { country: InfoCountry; manager: boolean; onEdit: () => void }) {
  const methods = manager ? country.methods : country.methods.filter((method) => method.active);
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-extrabold text-content">طرق الإرسال والاستقبال</h2>
        {manager && (
          <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" />} onClick={onEdit}>
            تعديل الطرق
          </Button>
        )}
      </div>
      {methods.length === 0 ? (
        <div className="rounded-2xl bg-surface-sunken p-6 text-center text-sm text-content-tertiary">لا طرق مسجّلة لهذه الدولة بعد</div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {methods.map((method) => (
            <MethodCard key={method.id} method={method} country={country} />
          ))}
        </div>
      )}
    </section>
  );
}

function MethodCard({ method, country }: { method: Method; country: InfoCountry }) {
  const unitOf = (code: string) => (code === LOCAL ? country.currencyAr : BASE_NAMES[code as Base] ?? code);
  const fee = figure(method.fee);
  const min = figure(method.min);
  const max = figure(method.max);
  /** The flat fee, also in shekels when it is written in another currency. */
  const feeInShekels =
    fee !== null && method.feeKind === 'FLAT' && method.feeCurrency !== 'ILS'
      ? convert(fee, method.feeCurrency, 'ILS', country.rates, 'SEND')
      : null;

  return (
    <article className={cn('flex flex-col gap-3 rounded-2xl bg-surface p-4 shadow-[var(--shadow-sm)] ring-1 ring-border-subtle', !method.active && 'opacity-60')}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-content">{method.name}</h3>
          <div className="mt-1 flex flex-wrap gap-1">
            {methodServes(method, 'SEND') && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-primary-subtle px-2 py-0.5 text-[10px] font-bold text-primary-text">
                <ArrowUpRight className="size-3" />
                إرسال
              </span>
            )}
            {methodServes(method, 'RECEIVE') && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-success-subtle px-2 py-0.5 text-[10px] font-bold text-success-text">
                <ArrowDownLeft className="size-3" />
                استقبال
              </span>
            )}
          </div>
        </div>
        <span
          className={cn(
            'rounded-full px-2 py-0.5 text-[10px] font-bold',
            method.active ? 'bg-success-subtle text-success-text' : 'bg-danger-subtle text-danger-text',
          )}
        >
          {method.active ? 'متاحة' : 'متوقفة'}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1.5 text-center">
        <Fact label="العمولة">
          {fee === null ? 'بلا' : method.feeKind === 'PERCENT' ? `${method.fee}%` : `${fmt(fee)} ${unitOf(method.feeCurrency)}`}
          {feeInShekels !== null && <div className="text-[10px] font-normal text-content-tertiary">≈ {fmt(feeInShekels)} شيكل</div>}
        </Fact>
        <Fact label="الحد الأدنى">{min === null ? '—' : `${fmt(min)} ${unitOf(method.limitCurrency)}`}</Fact>
        <Fact label="الحد الأعلى">{max === null ? '—' : `${fmt(max)} ${unitOf(method.limitCurrency)}`}</Fact>
      </div>

      {method.duration && (
        <div className="flex items-center gap-1.5 text-xs text-content-secondary">
          <Timer className="size-4 text-content-tertiary" />
          مدة الوصول: <b className="text-content">{method.duration}</b>
        </div>
      )}
      {method.requirements && (
        <div className="rounded-xl bg-surface-sunken p-2.5 text-xs">
          <div className="mb-0.5 font-bold text-content-secondary">المطلوب من الزبون</div>
          <p className="whitespace-pre-wrap text-content">{method.requirements}</p>
        </div>
      )}
      {method.notes && (
        <div className="rounded-xl bg-warning-subtle p-2.5 text-xs">
          <div className="mb-0.5 font-bold text-warning-text">ملاحظات</div>
          <p className="whitespace-pre-wrap text-content">{method.notes}</p>
        </div>
      )}
    </article>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-surface-sunken px-1 py-1.5">
      <div className="text-[10px] text-content-tertiary">{label}</div>
      <div className="font-mono text-xs font-extrabold text-content">{children}</div>
    </div>
  );
}
