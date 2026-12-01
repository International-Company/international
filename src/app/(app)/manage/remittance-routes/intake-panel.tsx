'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bot, ChevronDown, Save } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Badge, Button, Card, Skeleton } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';
import { Field, Switch, Textarea } from '@/ui/form';

interface Choice {
  id: string;
  nameAr: string;
  nameEn: string;
  number: string | null;
  linked: boolean;
}

interface Intake {
  numbers: string[];
  received: string;
  askCountry: string;
  choices: Choice[];
}

/**
 * Remittance notices taken in by themselves: the tellers' numbers it works on,
 * and what the customer is told. A number not switched on works as before.
 */
export function IntakePanel() {
  const { t, locale } = useLocale();
  const toast = useToast();
  const [data, setData] = useState<Intake | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const failure = useCallback(
    (cause: unknown) =>
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      ),
    [toast, t],
  );

  useEffect(() => {
    api.get<Intake>('/api/remittance-routes/intake').then(setData).catch(failure);
  }, [failure]);

  const change = (next: Partial<Intake>) => {
    setData((current) => (current ? { ...current, ...next } : current));
    setDirty(true);
  };

  const save = async () => {
    if (!data) return;
    setSaving(true);
    try {
      const saved = await api.post<Omit<Intake, 'choices'>>('/api/remittance-routes/intake', {
        numbers: data.numbers,
        received: data.received,
        askCountry: data.askCountry,
      });
      setData({ ...data, ...saved });
      setDirty(false);
      toast.success('تم حفظ الاستقبال التلقائي');
    } catch (cause) {
      failure(cause);
    } finally {
      setSaving(false);
    }
  };

  const on = data?.numbers.length ?? 0;

  return (
    <Card className="p-0">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-4 py-3 text-start">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <Bot className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-sm font-bold text-content">
            الاستقبال التلقائي للحوالات الواردة
            {data && <Badge tone={on ? 'success' : 'neutral'}>{on ? `يعمل على ${on} رقم` : 'متوقف'}</Badge>}
          </span>
          <span className="block text-xs text-content-secondary">
            يقرأ إشعار الحوالة الذي يرسله الزبون، يرد عليه، ثم يرسله لمجموعة الوكيل حسب الدولة المربوطة أدناه.
          </span>
        </span>
        <ChevronDown className={`size-4 shrink-0 text-content-secondary transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="space-y-4 border-t border-border-subtle px-4 py-4">
          {!data ? (
            <Skeleton className="h-32" />
          ) : (
            <>
              <section className="space-y-2">
                <h4 className="text-xs font-bold text-content-secondary">الأرقام التي يعمل عليها</h4>
                {data.choices.length === 0 ? (
                  <p className="text-sm text-content-secondary">لا توجد أرقام تلرات مربوطة بعد.</p>
                ) : (
                  <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
                    {data.choices.map((choice) => (
                      <li key={choice.id} className="px-3 py-2.5">
                        <Switch
                          checked={data.numbers.includes(choice.id)}
                          onCheckedChange={(checked) =>
                            change({
                              numbers: checked ? [...data.numbers, choice.id] : data.numbers.filter((id) => id !== choice.id),
                            })
                          }
                          label={
                            <span className="flex flex-wrap items-center gap-2">
                              {locale === 'en' ? choice.nameEn : choice.nameAr}
                              {choice.number && (
                                <span dir="ltr" className="text-xs text-content-secondary">
                                  +{choice.number}
                                </span>
                              )}
                              {!choice.linked && <Badge tone="warning">غير متصل الآن</Badge>}
                            </span>
                          }
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <Field label="الرد على الزبون عند استلام الإشعار" hint="يُرسل مقتبساً صورة الإشعار، بعد التعرف عليها كإشعار حوالة.">
                {(field) => <Textarea {...field} value={data.received} rows={3} onChange={(event) => change({ received: event.target.value })} />}
              </Field>
              <Field label="سؤال الدولة" hint="حين لا تظهر دولة الإرسال في الصورة. يُرسل الإشعار للمجموعة بعد جواب الزبون.">
                {(field) => <Textarea {...field} value={data.askCountry} rows={3} onChange={(event) => change({ askCountry: event.target.value })} />}
              </Field>

              <ul className="list-disc space-y-1 ps-5 text-xs text-content-secondary">
                <li>صور الإيصالات البنكية والهويات وغيرها لا تُعتبر إشعار حوالة ولا يُرد عليها.</li>
                <li>الإشعار المرسل مرتين برقم الحوالة نفسه لا يُسجَّل مرتين.</li>
                <li>إن لم تكن للدولة مجموعة، أو لم يكن الرقم في المجموعة، يبقى الإشعار «جديدة» للتلر كالمعتاد.</li>
                <li>لا يُرسل للوكيل اسم الزبون ولا رقمه.</li>
              </ul>

              <div className="flex justify-end">
                <Button variant="primary" icon={<Save />} onClick={save} loading={saving} disabled={!dirty}>
                  حفظ
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
