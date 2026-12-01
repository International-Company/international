'use client';

import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Alert, Badge, Button, Card, Skeleton } from '@/ui/primitives';
import { Dialog, useToast } from '@/ui/overlay';
import { Field, Select, Switch, Textarea } from '@/ui/form';

interface Setting {
  enabled: boolean;
  group: string | null;
  groupName: string | null;
  senderId: string | null;
  autoSend: boolean;
  received: string;
  done: string;
  senders: { id: string; nameAr: string; nameEn: string; number: string | null; linked: boolean }[];
  groups: { id: string; name: string; account: string }[];
}

/**
 * The private number's bot taking remittance notices in: whether it does, the
 * requests group its cards go to, the teller's number that sends to the
 * agents, and what the customer is told.
 */
export function BotSettings({ onClose, inline = false }: { onClose?: () => void; inline?: boolean }) {
  const { t, locale } = useLocale();
  const toast = useToast();
  const [data, setData] = useState<Setting | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get<Setting>('/api/inbox/board/bot')
      .then(setData)
      .catch((cause) => {
        toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
        onClose?.();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const change = (next: Partial<Setting>) => setData((current) => (current ? { ...current, ...next } : current));

  const save = async () => {
    if (!data) return;
    setSaving(true);
    try {
      await api.post('/api/inbox/board/bot', {
        enabled: data.enabled,
        group: data.group,
        groupName: data.groups.find((group) => group.id === data.group)?.name ?? data.groupName,
        senderId: data.senderId,
        autoSend: data.autoSend,
        received: data.received,
        done: data.done,
      });
      toast.success('تم حفظ إعدادات بوت الحوالات');
      if (!inline) onClose?.();
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setSaving(false);
    }
  };

  const groupKnown = data?.group ? data.groups.some((group) => group.id === data.group) : true;

  const body = (
    <>
      {!data ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="space-y-4">
          <Switch
            checked={data.enabled}
            onCheckedChange={(enabled) => change({ enabled })}
            label={<span className="font-bold">تشغيل استقبال الحوالات عبر البوت</span>}
            description="متوقف: يرد البوت كما يرد اليوم تماماً. ما ليس صورة حوالة يُرد عليه كالمعتاد دائماً."
          />

          <Field label="مجموعة طلبات الحوالات" hint="يجب أن يكون الرقم الخاص (أو رقم المكتب) عضواً فيها.">
            {(props) => (
              <Select
                {...props}
                value={data.group ?? ''}
                onChange={(event) => change({ group: event.target.value || null })}
                options={[
                  { value: '', label: '— اختر المجموعة —' },
                  ...(!groupKnown && data.group ? [{ value: data.group, label: data.groupName ?? data.group }] : []),
                  ...data.groups.map((group) => ({ value: group.id, label: `${group.name}${group.account === 'private' ? ' · الرقم الخاص' : ''}` })),
                ]}
              />
            )}
          </Field>

          <Field label="الرقم الذي يرسل للوكلاء" hint="رقم تلر عضو في مجموعات الوكلاء (مجموعات «توجيه الحوالات»). منه تُرسل الحوالة ويُقرأ رد الوكيل.">
            {(props) => (
              <Select
                {...props}
                value={data.senderId ?? ''}
                onChange={(event) => change({ senderId: event.target.value || null })}
                options={[
                  { value: '', label: '— اختر الرقم —' },
                  ...data.senders.map((sender) => ({
                    value: sender.id,
                    label: `${locale === 'en' ? sender.nameEn : sender.nameAr}${sender.number ? ` · +${sender.number}` : ''}${sender.linked ? '' : ' (غير متصل)'}`,
                  })),
                ]}
              />
            )}
          </Field>

          <Switch
            checked={data.autoSend}
            onCheckedChange={(autoSend) => change({ autoSend })}
            label="إرسال تلقائي لمجموعة الوكيل حسب الدولة"
            description="عند اكتمال الطلب تُرسل الحوالة وحدها لمجموعة دولتها من «توجيه الحوالات». متوقف: تبقى في «واردة» وتُرسل بضغطة."
          />

          <Field label="الرد عند وصول الإشعار" hint="يُتبع بالمبلغ إن قُرئ، ثم بأول سؤال.">
            {(props) => <Textarea {...props} rows={2} value={data.received} onChange={(event) => change({ received: event.target.value })} />}
          </Field>
          <Field label="الرد بعد اكتمال المعلومات">
            {(props) => <Textarea {...props} rows={2} value={data.done} onChange={(event) => change({ done: event.target.value })} />}
          </Field>

          <Alert tone="neutral">
            <ul className="list-disc space-y-1 ps-4 text-xs">
              <li>يسأل البوت فقط عما ينقص: اسم المستلم كما في الحوالة، الدولة إن لم تظهر، طريقة الاستلام (نقداً أو أحد حسابات التحويل كبال باي)، ثم رقم المحفظة أو الحساب.</li>
              <li>إن توقف الزبون عن الإجابة 30 دقيقة تُنشر الحوالة بما أعطاه، مع علامة «لم يُكمل».</li>
              <li>إن تدخّل موظف في المحادثة من هاتف الرقم الخاص يتوقف البوت عن الأسئلة.</li>
              <li>الزبون يستطيع كتابة «إلغاء» لإيقاف الطلب.</li>
            </ul>
          </Alert>
          {data.enabled && (!data.group || !data.senderId) && <Badge tone="warning">اختر المجموعة والرقم قبل التشغيل</Badge>}
        </div>
      )}
    </>
  );
  const save_ = (
    <Button variant="primary" icon={<Save />} loading={saving} disabled={!data} onClick={() => void save()}>
      حفظ
    </Button>
  );
  const title = 'بوت استقبال الحوالات';
  const description = 'يستقبل البوت على الرقم الخاص إشعار الحوالة من الزبون، يسأله ما ينقص، ينشرها في مجموعة الطلبات، وتظهر في «واردة» على مكتب الاستقبال.';

  // A tab of the desk, as the bank desk's own bot settings are; or a window over it.
  if (inline) {
    return (
      <Card className="space-y-4 p-4 sm:p-5">
        <div>
          <h2 className="text-base font-bold text-content">{title}</h2>
          <p className="mt-1 text-sm text-content-secondary">{description}</p>
        </div>
        {body}
        <div className="flex justify-end border-t border-border-subtle pt-3">{save_}</div>
      </Card>
    );
  }
  return (
    <Dialog
      open
      onClose={() => onClose?.()}
      size="lg"
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={() => onClose?.()}>
            {t('common.cancel')}
          </Button>
          {save_}
        </>
      }
    >
      {body}
    </Dialog>
  );
}
