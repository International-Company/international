'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil, RotateCcw, Send } from 'lucide-react';
import { formatDateTime } from '@/i18n/format';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { networkLabel } from '@/lib/network-label';
import { nextReport, retotal, type GroupReportSettings } from '@/modules/usdt/group-report';
import { Select, Switch, Textarea } from '@/ui/form';
import { ConfirmDialog, useToast } from '@/ui/overlay';
import { Alert, Button, Card, CardBody, CardHeader } from '@/ui/primitives';
import { GroupPicker } from './group-picker';

interface Group {
  id: string;
  name: string;
  size: number;
  account: 'main' | 'second' | 'private';
}

type Which = 'NOW' | 'LAST';

/** Every half hour; midnight first, as it is the day's own end. */
const TIMES = Array.from({ length: 48 }, (_, index) => {
  const value = `${String(Math.floor(index / 2)).padStart(2, '0')}:${index % 2 ? '30' : '00'}`;
  return { value, label: index === 0 ? '00:00 (منتصف الليل)' : value };
});

/** The USDT receipts group in one place: which group, when it is told, and what. */
export function UsdtGroupView({
  group: linked,
  options: stored,
  addresses,
  sentAt: lastSent,
  error,
  canManage,
}: {
  group: { id: string; name: string } | null;
  options: GroupReportSettings;
  addresses: { id: string; label: string; labelAr: string; network: string; address: string }[];
  sentAt: string | null;
  error: string | null;
  canManage: boolean;
}) {
  const { t, ln, locale } = useLocale();
  /** By the office's clock, as the time chosen is, wherever the manager is reading. */
  const officeTime = (at: Date | string) => formatDateTime(at, locale, 'Asia/Hebron');
  const toast = useToast();
  const router = useRouter();
  const [group, setGroup] = useState(linked);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [saved, setSaved] = useState(stored);
  const [options, setOptions] = useState(stored);
  const [busy, setBusy] = useState<'groups' | 'group' | 'save' | 'send' | null>(null);
  const [which, setWhich] = useState<Which>('NOW');
  const [preview, setPreview] = useState<string | null>(null);
  /** The message as the manager is changing it; null while it is the bot's own. */
  const [draft, setDraft] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  /** Where the manager was typing: the sums made again below must not move them. */
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caret.current === null || !box.current) return;
    box.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [draft]);
  const [sentAt, setSentAt] = useState(lastSent);
  const [confirming, setConfirming] = useState(false);
  /** Told by the browser's clock, so only once the page is open in it. */
  const [next, setNext] = useState<Date | null>(null);

  const changed = JSON.stringify(options) !== JSON.stringify(saved);
  const set = (patch: Partial<GroupReportSettings>) => setOptions((current) => ({ ...current, ...patch }));
  const included = addresses.filter((entry) => !options.excluded.includes(entry.id)).length;

  // Linked to another group in the WhatsApp tab meanwhile: the one named here is the one written to.
  useEffect(() => setGroup(linked), [linked?.id, linked?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setNext(nextReport(new Date(), saved.time)), [saved.time]);

  const failure = (cause: unknown) =>
    toast.error(
      t('errors.title'),
      cause instanceof ApiError
        ? cause.issues[0]?.message || say(t, cause.messageKey, cause.params) || cause.message
        : t('errors.generic'),
    );

  // The message as the choices on the page make it, before they are saved.
  useEffect(() => {
    if (!canManage) return;
    let live = true;
    const timer = setTimeout(() => {
      api
        .post<{ text: string }>('/api/admin/usdt-group', { action: 'preview', which, options })
        .then((result) => live && setPreview(result.text))
        .catch(() => live && setPreview(null));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [which, options, canManage]);

  const run = async (what: NonNullable<typeof busy>, work: () => Promise<void>) => {
    setBusy(what);
    try {
      await work();
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };

  const openGroups = () => run('groups', async () => setGroups(await api.get<Group[]>('/api/admin/whatsapp/groups')));

  const saveGroup = (id: string) =>
    run('group', async () => {
      const name = groups?.find((entry) => entry.id === id)?.name ?? '';
      await api.post('/api/admin/whatsapp', { action: 'route', category: 'USDT_DAILY', id, name });
      setGroup(id ? { id, name } : null);
      setGroups(null);
      toast.success(t('whatsapp.groupSaved'));
      router.refresh();
    });

  const save = () =>
    run('save', async () => {
      const kept = await api.put<GroupReportSettings>('/api/admin/usdt-group', options);
      setSaved(kept);
      setOptions(kept);
      if (!kept.allowEdit) setDraft(null);
      toast.success('حُفظت الإعدادات');
    });

  const send = () =>
    run('send', async () => {
      const result = await api.post<{ sentAt: string }>('/api/admin/usdt-group', {
        action: 'send',
        which,
        ...(draft !== null ? { text: draft } : {}),
      });
      setSentAt(result.sentAt);
      setConfirming(false);
      setDraft(null);
      toast.success('أُرسل إلى المجموعة');
    });

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-content">{t('nav.usdtGroup')}</h2>
        <p className="text-sm text-content-secondary">
          في نهاية كل يوم يرسل البوت إلى المجموعة إجمالي ما سجّله التلرات على كل عنوان باسمه، ثم الإجمالي العام، ثم ما بيع من «بيع (تسجيل)» والمتبقي بعده. ما وصل ولم يُسجّل لا يدخل فيه.
        </p>
      </div>
      <Card className="overflow-visible">
        <CardHeader title="المجموعة" description="المجموعة التي يصلها الإجمالي. يجب أن يكون رقم البوت عضواً فيها." />
        <CardBody>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {groups === null ? (
              <span className={group ? 'font-semibold text-content' : 'text-sm text-content-tertiary'}>
                {group ? group.name || group.id : 'لم تُربط مجموعة بعد'}
              </span>
            ) : (
              <GroupPicker
                groups={groups}
                value={group?.id ?? ''}
                currentName={group?.name}
                unsetLabel="بدون مجموعة"
                ariaLabel="المجموعة"
                disabled={busy === 'group'}
                labelOf={(entry) =>
                  `${entry.name} (${entry.size})${entry.account === 'main' ? '' : ` · ${t(entry.account === 'second' ? 'whatsapp.secondShort' : 'whatsapp.privateShort')}`}`
                }
                onChange={(id) => void saveGroup(id)}
              />
            )}
            {canManage &&
              (groups === null ? (
                <Button size="sm" variant="secondary" loading={busy === 'groups'} onClick={() => void openGroups()}>
                  {group ? 'تغيير المجموعة' : 'اختيار المجموعة'}
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setGroups(null)}>
                  {t('common.close')}
                </Button>
              ))}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="الإرسال اليومي" description="يُرسل مرة واحدة كل يوم، بعد الوقت بنحو خمس إلى عشر دقائق حتى تُقرأ آخر الاستلامات." />
        <CardBody className="space-y-4">
          <Switch
            checked={options.enabled}
            onCheckedChange={(enabled) => set({ enabled })}
            disabled={!canManage}
            label="إرسال الإجمالي في نهاية اليوم"
          />
          <div className="max-w-xs space-y-1.5">
            <label htmlFor="report-time" className="block text-sm font-medium text-content">نهاية اليوم (بتوقيت المكتب)</label>
            <Select
              id="report-time"
              value={options.time}
              disabled={!canManage}
              onChange={(event) => set({ time: event.target.value })}
              options={TIMES.some((entry) => entry.value === options.time) ? TIMES : [{ value: options.time, label: options.time }, ...TIMES]}
            />
          </div>
          <p className="text-xs text-content-secondary">
            يُحسب اليوم من هذا الوقت إلى مثله في اليوم التالي، فلا يضيع استلام بين تقريرين.
          </p>
          {saved.enabled && !group && <Alert tone="warning">اختر المجموعة أولاً، فلن يُرسل شيء قبل ربطها.</Alert>}
          {error && <Alert tone="danger" title="لم يصل آخر تقرير إلى المجموعة">{error}</Alert>}
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-content-secondary">
            {saved.enabled && group && next && (
              <div className="flex gap-1.5">
                <dt>الإرسال القادم:</dt>
                <dd className="font-semibold text-content">{officeTime(next)}</dd>
              </div>
            )}
            <div className="flex gap-1.5">
              <dt>آخر إرسال:</dt>
              <dd className="font-semibold text-content">{sentAt ? officeTime(sentAt) : 'لم يُرسل بعد'}</dd>
            </div>
          </dl>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="العناوين" description="العنوان الجديد الذي تضيفه إلى الشباك يدخل في التقرير وحده." />
        <CardBody className="divide-y divide-border-subtle py-0">
          {addresses.length === 0 && <p className="py-4 text-sm text-content-tertiary">لا عناوين مفعّلة على الشباك.</p>}
          {addresses.map((entry) => {
            const on = !options.excluded.includes(entry.id);
            return (
              <Switch
                key={entry.id}
                className="py-3"
                checked={on}
                // One at least: a report of no address says nothing.
                disabled={!canManage || (on && included === 1)}
                onCheckedChange={(checked) =>
                  set({ excluded: checked ? options.excluded.filter((id) => id !== entry.id) : [...options.excluded, entry.id] })
                }
                label={ln(entry, 'label')}
                description={
                  <span>
                    {networkLabel(entry.network)} ·{' '}
                    <span className="ltr-content font-mono">
                      {entry.address.length > 16 ? `${entry.address.slice(0, 6)}…${entry.address.slice(-6)}` : entry.address}
                    </span>
                  </span>
                }
              />
            );
          })}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="شكل الرسالة" />
        <CardBody className="space-y-4">
          <Switch checked={options.showCount} disabled={!canManage} onCheckedChange={(showCount) => set({ showCount })} label="عدد الاستلامات" description="تحت مبلغ كل عنوان وتحت الإجمالي." />
          <Switch checked={options.showNetwork} disabled={!canManage} onCheckedChange={(showNetwork) => set({ showNetwork })} label="اسم الشبكة" description="بجانب اسم العنوان، مثل TRC20." />
          <Switch checked={options.showEmpty} disabled={!canManage} onCheckedChange={(showEmpty) => set({ showEmpty })} label="العناوين التي لم يصلها شيء" description="تظهر بمبلغ صفر." />
          <Switch checked={options.allowEdit} disabled={!canManage} onCheckedChange={(allowEdit) => set({ allowEdit })} label="تعديل الرسالة قبل الإرسال" description="يظهر زر «تعديل الرسالة» تحت المعاينة عند الإرسال اليدوي." />
        </CardBody>
      </Card>

      {canManage && (changed || busy === 'save') && (
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-2 rounded-2xl bg-surface p-3 shadow-[var(--shadow-lg)] ring-1 ring-border-base">
          <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>حفظ الإعدادات</Button>
          <Button variant="ghost" onClick={() => setOptions(saved)}>تراجع</Button>
          <span className="text-xs font-semibold text-warning-text">تغييرات غير محفوظة</span>
        </div>
      )}

      {canManage && (
        <Card>
          <CardHeader title="معاينة الرسالة" description="من العمليات المسجّلة فعلاً. لا يُرسل شيء حتى تضغط «إرسال الآن»." />
          <CardBody className="space-y-3">
            <div role="radiogroup" aria-label="اليوم" className="grid max-w-md grid-cols-2 gap-1 rounded-xl bg-surface-sunken p-1">
              {([['NOW', 'اليوم حتى الآن'], ['LAST', 'آخر يوم مكتمل']] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={which === value}
                  onClick={() => {
                    setWhich(value);
                    // Another day's figures: what was written for the last one does not carry over.
                    setDraft(null);
                  }}
                  className={`min-h-10 rounded-lg px-2 text-sm font-medium transition-colors ${which === value ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-secondary hover:text-content'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {draft === null ? (
              <p dir="rtl" className="max-w-md whitespace-pre-wrap break-words rounded-2xl bg-success-subtle px-4 py-3 text-sm leading-6 text-content">
                {preview === null ? '…' : bold(preview)}
              </p>
            ) : (
              <div className="max-w-md space-y-1.5">
                <Textarea
                  dir="rtl"
                  aria-label="نص الرسالة"
                  rows={Math.min(24, Math.max(8, draft.split('\n').length + 1))}
                  maxLength={6000}
                  value={draft}
                  ref={box}
                  onChange={(event) => {
                    caret.current = event.target.selectionStart;
                    setDraft(retotal(event.target.value));
                  }}
                  className="rounded-2xl bg-success-subtle text-sm leading-6"
                />
                <p className="text-xs text-content-secondary">
                  يُرسل كما كتبته، بشكل رسالة البوت المعتاد. الإجمالي والمتبقي يُحسبان من جديد مع كل تعديل. ضع الكلام بين نجمتين *هكذا* ليظهر عريضاً.
                </p>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                icon={<Send />}
                disabled={!group || changed || preview === null || (draft !== null && draft.trim() === '')}
                onClick={() => setConfirming(true)}
              >
                إرسال الآن
              </Button>
              {!saved.allowEdit ? null : draft === null ? (
                <Button variant="ghost" icon={<Pencil />} disabled={preview === null} onClick={() => preview !== null && setDraft(preview)}>
                  تعديل الرسالة
                </Button>
              ) : (
                <Button variant="ghost" icon={<RotateCcw />} onClick={() => setDraft(null)}>
                  إلغاء التعديل
                </Button>
              )}
            </div>
            {(!group || changed) && (
              <p className="text-xs text-content-secondary">{group ? 'احفظ التغييرات أولاً ثم أرسل.' : 'اختر المجموعة أولاً.'}</p>
            )}
          </CardBody>
        </Card>
      )}

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void send()}
        title="إرسال الرسالة الآن؟"
        message={`سيرى أعضاء مجموعة «${group?.name ?? ''}» المبالغ فوراً.`}
        confirmLabel="إرسال"
        cancelLabel={t('common.cancel')}
        loading={busy === 'send'}
      />
    </div>
  );
}

/** WhatsApp's *bold*, as it will look there. */
function bold(text: string) {
  return text.split(/\*([^*\n]+)\*/).map((part, index) => (index % 2 ? <strong key={index}>{part}</strong> : part));
}
