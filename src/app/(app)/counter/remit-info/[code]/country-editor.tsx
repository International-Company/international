'use client';

import { useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { Dialog } from '@/ui/overlay';
import { Switch } from '@/ui/form';
import { cn } from '@/ui/utils';
import {
  BASE_NAMES,
  BASES,
  blankMethod,
  FEE_KINDS,
  inverseOf,
  LOCAL,
  METHOD_KINDS,
  METHOD_NAMES,
  upsideDown,
  type Method,
  type MethodWay,
  type Rates,
} from '@/modules/remit-info/remit-info';
import type { InfoCountry } from '@/modules/remit-info/remit-info.service';

export type Section = 'rates' | 'methods' | 'info';

const TITLES: Record<Section, string> = {
  rates: 'أسعار التصريف',
  methods: 'طرق الإرسال والاستقبال',
  info: 'معلومات الدولة',
};

const WAYS: { key: MethodWay; label: string }[] = [
  { key: 'BOTH', label: 'إرسال واستقبال' },
  { key: 'SEND', label: 'إرسال فقط' },
  { key: 'RECEIVE', label: 'استقبال فقط' },
];

const inputClass =
  'h-10 w-full rounded-lg bg-surface-sunken px-2.5 text-sm text-content outline-none ring-1 ring-border-subtle focus:ring-2 focus:ring-primary';

/** The manager's edit of one part of a country: its rates, its methods, or its details. */
export function CountryEditor({
  country,
  section,
  onClose,
  onSave,
}: {
  country: InfoCountry;
  section: Section;
  onClose: () => void;
  onSave: (body: Record<string, unknown>) => Promise<void>;
}) {
  const [rates, setRates] = useState<Rates>(country.rates);
  const [methods, setMethods] = useState<Method[]>(country.methods);
  const [info, setInfo] = useState({
    nameAr: country.nameAr,
    currency: country.currency,
    currencyAr: country.currencyAr,
    notes: country.notes,
  });
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await onSave(section === 'rates' ? { rates } : section === 'methods' ? { methods } : info);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${TITLES[section]} — ${country.nameAr}`}
      size={section === 'methods' ? 'xl' : 'lg'}
      closeOnBackdrop={false}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>إلغاء</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>حفظ</Button>
        </div>
      }
    >
      {section === 'rates' && <RatesEditor country={country} rates={rates} onChange={setRates} />}
      {section === 'methods' && <MethodsEditor country={country} methods={methods} onChange={setMethods} />}
      {section === 'info' && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Labeled label="اسم الدولة">
              <input className={inputClass} value={info.nameAr} onChange={(e) => setInfo({ ...info, nameAr: e.target.value })} />
            </Labeled>
            <Labeled label="رمز العملة" hint="مثل لبنان: تُصرف الحوالات بالدولار USD">
              <input
                dir="ltr"
                maxLength={3}
                className={cn(inputClass, 'font-mono uppercase')}
                value={info.currency}
                onChange={(e) => setInfo({ ...info, currency: e.target.value.toUpperCase() })}
              />
            </Labeled>
            <Labeled label="اسم العملة">
              <input className={inputClass} value={info.currencyAr} onChange={(e) => setInfo({ ...info, currencyAr: e.target.value })} />
            </Labeled>
          </div>
          <Labeled label="ما يجب أن يعرفه التلر" hint="تعليمات، تحذيرات، أوقات العمل، أسماء الوكلاء… تظهر بارزة في صفحة الدولة">
            <textarea
              rows={8}
              className={cn(inputClass, 'h-auto py-2 leading-relaxed')}
              value={info.notes}
              onChange={(e) => setInfo({ ...info, notes: e.target.value })}
            />
          </Labeled>
        </div>
      )}
    </Dialog>
  );
}

function Labeled({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-bold text-content-secondary">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-content-tertiary">{hint}</span>}
    </label>
  );
}

/** A rate per base and way, each with its inverse as it is typed, so a slip shows at once. */
function RatesEditor({ country, rates, onChange }: { country: InfoCountry; rates: Rates; onChange: (rates: Rates) => void }) {
  const set = (base: (typeof BASES)[number], key: 'send' | 'receive', value: string) =>
    onChange({ ...rates, [base]: { ...rates[base], [key]: value } });

  return (
    <div className="space-y-3">
      <p className="rounded-xl bg-surface-sunken p-3 text-xs leading-relaxed text-content-secondary">
        اكتب كم <b>{country.currencyAr}</b> تساوي <b>وحدة واحدة</b> من كل عملة، مثل: 1 دولار = 48.5 جنيه.
        <br />
        <b>سعر الإرسال</b>: ما يستلمه المستفيد هناك مقابل كل وحدة يدفعها الزبون هنا.{' '}
        <b>سعر الاستقبال</b>: كم من عملة الدولة نحسبها بوحدة واحدة عند صرف حوالة واردة.
        <br />
        اترك الخانة فارغة إن لم تتعامل بهذه العملة.
      </p>
      <div className="space-y-2">
        {BASES.map((base) => {
          const wrong = upsideDown(rates[base]);
          return (
            <div key={base} className={cn('rounded-xl p-3 ring-1', wrong ? 'bg-warning-subtle ring-warning/40' : 'ring-border-subtle')}>
              <div className="mb-2 flex items-center justify-between text-sm font-extrabold text-content">
                <span>
                  1 {BASE_NAMES[base]} <span className="font-mono text-xs text-content-tertiary">{base}</span>
                </span>
                {wrong && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-warning-text">
                    <AlertTriangle className="size-3.5" />
                    الإرسال أعلى من الاستقبال
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(['send', 'receive'] as const).map((key) => {
                  const inverse = inverseOf(rates[base][key]);
                  return (
                    <div key={key}>
                      <span className="mb-1 block text-[11px] font-bold text-content-secondary">{key === 'send' ? 'إرسال' : 'استقبال'}</span>
                      <div className="flex items-center rounded-lg bg-surface-sunken ring-1 ring-border-subtle focus-within:ring-2 focus-within:ring-primary">
                        <input
                          dir="ltr"
                          inputMode="decimal"
                          value={rates[base][key]}
                          onChange={(e) => set(base, key, e.target.value)}
                          placeholder="—"
                          className="h-10 min-w-0 flex-1 bg-transparent px-2.5 font-mono text-sm font-bold text-content outline-none"
                        />
                        <span className="pe-2.5 font-mono text-[11px] text-content-tertiary">{country.currency}</span>
                      </div>
                      <span dir="ltr" className="mt-0.5 block h-4 text-right font-mono text-[10px] text-content-tertiary">
                        {inverse ? `1 ${country.currency} = ${inverse} ${base}` : rates[base][key].trim() ? 'رقم غير صالح' : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const CURRENCY_CHOICES = (country: InfoCountry) => [
  ...BASES.map((base) => ({ value: base, label: BASE_NAMES[base] })),
  { value: LOCAL, label: country.currencyAr },
];

/** The methods as cards: added by kind, moved up and down, each with its fee, limits, time and requirements. */
function MethodsEditor({ country, methods, onChange }: { country: InfoCountry; methods: Method[]; onChange: (methods: Method[]) => void }) {
  const update = (id: string, change: Partial<Method>) =>
    onChange(methods.map((method) => (method.id === id ? { ...method, ...change } : method)));
  const move = (index: number, by: number) => {
    const next = [...methods];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    onChange(next);
  };
  const currencies = CURRENCY_CHOICES(country);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {METHOD_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            disabled={methods.length >= 20}
            onClick={() => onChange([...methods, blankMethod(kind)])}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-surface px-2.5 text-xs font-bold text-content-secondary ring-1 ring-border-subtle hover:bg-surface-hover disabled:opacity-50"
          >
            <Plus className="size-3.5" />
            {METHOD_NAMES[kind]}
          </button>
        ))}
      </div>

      {methods.length === 0 && (
        <div className="rounded-xl bg-surface-sunken p-6 text-center text-sm text-content-tertiary">أضف طريقة من الأزرار أعلاه</div>
      )}

      {methods.map((method, index) => (
        <div key={method.id} className="space-y-3 rounded-xl p-3 ring-1 ring-border-subtle">
          <div className="flex flex-wrap items-center gap-2">
            <input
              className={cn(inputClass, 'max-w-xs flex-1 font-bold')}
              value={method.name}
              placeholder="اسم الطريقة"
              onChange={(e) => update(method.id, { name: e.target.value })}
            />
            <div className="inline-flex rounded-lg bg-surface-sunken p-0.5">
              {WAYS.map((way) => (
                <button
                  key={way.key}
                  type="button"
                  onClick={() => update(method.id, { way: way.key })}
                  className={cn(
                    'h-8 rounded-md px-2 text-[11px] font-bold',
                    method.way === way.key ? 'bg-surface text-content shadow-sm' : 'text-content-tertiary',
                  )}
                >
                  {way.label}
                </button>
              ))}
            </div>
            <Switch checked={method.active} onCheckedChange={(active) => update(method.id, { active })} label={method.active ? 'متاحة' : 'متوقفة'} />
            <div className="ms-auto flex gap-1">
              <IconButton label="أعلى" disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp className="size-4" /></IconButton>
              <IconButton label="أسفل" disabled={index === methods.length - 1} onClick={() => move(index, 1)}><ArrowDown className="size-4" /></IconButton>
              <IconButton label="حذف" onClick={() => onChange(methods.filter((m) => m.id !== method.id))}><Trash2 className="size-4 text-danger-text" /></IconButton>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-4">
            <Labeled label="العمولة">
              <div className="flex gap-1">
                <input dir="ltr" inputMode="decimal" className={cn(inputClass, 'font-mono')} value={method.fee} placeholder="0" onChange={(e) => update(method.id, { fee: e.target.value })} />
                <select
                  className={cn(inputClass, 'w-auto')}
                  value={method.feeKind === 'PERCENT' ? 'PERCENT' : method.feeCurrency}
                  onChange={(e) =>
                    e.target.value === 'PERCENT'
                      ? update(method.id, { feeKind: FEE_KINDS[1] })
                      : update(method.id, { feeKind: FEE_KINDS[0], feeCurrency: e.target.value })
                  }
                >
                  <option value="PERCENT">٪ نسبة</option>
                  {currencies.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
            </Labeled>
            <Labeled label="الحد الأدنى">
              <input dir="ltr" inputMode="decimal" className={cn(inputClass, 'font-mono')} value={method.min} placeholder="—" onChange={(e) => update(method.id, { min: e.target.value })} />
            </Labeled>
            <Labeled label="الحد الأعلى">
              <input dir="ltr" inputMode="decimal" className={cn(inputClass, 'font-mono')} value={method.max} placeholder="—" onChange={(e) => update(method.id, { max: e.target.value })} />
            </Labeled>
            <Labeled label="عملة الحدود">
              <select className={inputClass} value={method.limitCurrency} onChange={(e) => update(method.id, { limitCurrency: e.target.value })}>
                {currencies.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </Labeled>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <Labeled label="مدة الوصول">
              <input className={inputClass} value={method.duration} placeholder="فوري، 24 ساعة…" onChange={(e) => update(method.id, { duration: e.target.value })} />
            </Labeled>
            <Labeled label="المطلوب من الزبون">
              <textarea rows={2} className={cn(inputClass, 'h-auto py-2')} value={method.requirements} placeholder="هوية، جواز سفر، رقم الحساب…" onChange={(e) => update(method.id, { requirements: e.target.value })} />
            </Labeled>
            <Labeled label="ملاحظات للتلر">
              <textarea rows={2} className={cn(inputClass, 'h-auto py-2')} value={method.notes} onChange={(e) => update(method.id, { notes: e.target.value })} />
            </Labeled>
          </div>
        </div>
      ))}
    </div>
  );
}

function IconButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-8 items-center justify-center rounded-lg text-content-secondary hover:bg-surface-hover disabled:opacity-30"
    >
      {children}
    </button>
  );
}
