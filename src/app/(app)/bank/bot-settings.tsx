'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  BadgeCheck,
  Bot,
  CheckCheck,
  ChevronLeft,
  HelpCircle,
  Landmark,
  RotateCcw,
  ShieldCheck,
  SplitSquareHorizontal,
  Users,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button, Skeleton } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';

type Receipts = 'all' | 'first' | 'none';

interface Settings {
  reply: boolean;
  receipts: Receipts;
  words: string;
  marks: boolean;
  partNotice: boolean;
  inquiry: string;
  forward: { reply: boolean; withReceipt: boolean; words: string; marks: boolean };
}

type SectionKey = 'request' | 'forward' | 'parts' | 'inquiry';

const DEFAULT_WORDS = '{الحساب}\n✅ تم التحويل';
const DEFAULT_INQUIRY = '❓ استعلام: هل تم تنفيذ هذا التحويل؟';
const DEFAULTS: Settings = {
  reply: true,
  receipts: 'all',
  words: DEFAULT_WORDS,
  marks: true,
  partNotice: true,
  inquiry: DEFAULT_INQUIRY,
  forward: { reply: true, withReceipt: true, words: DEFAULT_WORDS, marks: true },
};

/** The sample transfer every preview shows. */
const SAMPLE = { account: '0599123456', amount: '1,250 ILS', name: 'تحويل بنك فلسطين' };

/** The words as the group reads them, a sample transfer's own filled in. */
function fill(template: string): string {
  const lines = template
    .split('\n')
    .map((line) => line.replace(/\{الحساب\}/g, SAMPLE.account).replace(/\{المبلغ\}/g, SAMPLE.amount).trim())
    .filter(Boolean);
  return lines.length ? lines.join('\n') : '✅ تم التحويل';
}

const SECTIONS: { key: SectionKey; icon: typeof Bot; title: string; caption: string }[] = [
  { key: 'request', icon: Landmark, title: 'مجموعة الطلب', caption: 'الرد عند تنفيذ التحويل' },
  { key: 'forward', icon: Users, title: 'مجموعات التوجيه', caption: 'الرد عند وصول الإشعار' },
  { key: 'parts', icon: SplitSquareHorizontal, title: 'الدفعات', caption: 'التحويل على أجزاء' },
  { key: 'inquiry', icon: HelpCircle, title: 'الاستعلام', caption: 'سؤال «هل تم؟»' },
];

/**
 * بوت المجموعات — how the bot answers once a transfer is sent, set as a bank's
 * console sets a channel: one section at a time, each row a setting with what
 * it does, and beside them the group as it will read it, on a phone.
 */
export function BotSettings() {
  const { t } = useLocale();
  const toast = useToast();
  const [saved, setSaved] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [active, setActive] = useState<SectionKey>('request');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get<Settings>('/api/bank/bot-settings')
      .then((found) => {
        setSaved(found);
        setDraft(found);
      })
      .catch(() => {
        setSaved(DEFAULTS);
        setDraft(DEFAULTS);
      });
  }, []);

  const changed = useMemo(() => JSON.stringify(saved) !== JSON.stringify(draft), [saved, draft]);
  const custom = useMemo(() => draft !== null && JSON.stringify(draft) !== JSON.stringify(DEFAULTS), [draft]);

  if (!draft) {
    return (
      <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_20rem]">
        <Skeleton className="h-64 rounded-2xl" />
        <Skeleton className="h-[32rem] rounded-2xl" />
        <Skeleton className="hidden h-[32rem] rounded-[2rem] xl:block" />
      </div>
    );
  }
  const set = (patch: Partial<Settings>) => setDraft({ ...draft, ...patch });
  const setForward = (patch: Partial<Settings['forward']>) => setDraft({ ...draft, forward: { ...draft.forward, ...patch } });
  const on: Record<SectionKey, boolean> = {
    request: draft.reply || draft.marks,
    forward: draft.forward.reply || draft.forward.marks,
    parts: draft.partNotice,
    inquiry: true,
  };

  const save = async () => {
    setBusy(true);
    try {
      const result = await api.post<Settings>('/api/bank/bot-settings', draft);
      setSaved(result);
      setDraft(result);
      toast.success('حُفظت إعدادات البوت', 'تُطبَّق على التحويلات التالية مباشرة.');
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 pb-24">
      {/* --- What this is, and where it stands --- */}
      <header className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface px-4 py-3 ring-1 ring-border-subtle">
        <span className="grid size-11 place-items-center rounded-xl bg-[#0b3b6f] text-white">
          <Bot className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-black">إعدادات بوت المجموعات</h2>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold',
                custom ? 'bg-primary-subtle text-primary-text' : 'bg-surface-sunken text-content-secondary',
              )}
            >
              <ShieldCheck className="size-3" />
              {custom ? 'إعدادات مخصّصة' : 'الإعدادات الافتراضية'}
            </span>
          </div>
          <p className="text-xs text-content-tertiary">ردود البوت في مجموعات واتساب عند تنفيذ التحويلات البنكية. تُطبَّق التغييرات على التحويلات التالية فور الحفظ.</p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => setDraft(DEFAULTS)} disabled={!custom}>
          <RotateCcw className="size-4" />
          استعادة الافتراضي
        </Button>
      </header>

      <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_20rem]">
        {/* --- The sections --- */}
        <nav className="h-fit overflow-hidden rounded-2xl bg-surface ring-1 ring-border-subtle lg:sticky lg:top-4" aria-label="الأقسام">
          <div className="border-b border-border-subtle px-4 py-2.5 text-[11px] font-bold uppercase tracking-wide text-content-tertiary">الأقسام</div>
          <ul className="flex gap-1 overflow-x-auto p-1.5 lg:block lg:space-y-0.5 lg:overflow-visible">
            {SECTIONS.map(({ key, icon: Icon, title, caption }) => (
              <li key={key} className="shrink-0">
                <button
                  type="button"
                  onClick={() => setActive(key)}
                  aria-current={active === key ? 'page' : undefined}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start transition',
                    active === key ? 'bg-primary-subtle' : 'hover:bg-surface-sunken',
                  )}
                >
                  <Icon className={cn('size-4 shrink-0', active === key ? 'text-primary-text' : 'text-content-tertiary')} />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block text-sm font-bold', active === key && 'text-primary-text')}>{title}</span>
                    <span className="block truncate text-[11px] text-content-tertiary">{caption}</span>
                  </span>
                  <span className={cn('size-2 shrink-0 rounded-full', on[key] ? 'bg-success' : 'bg-border-strong')} title={on[key] ? 'مفعّل' : 'متوقف'} />
                  <ChevronLeft className="hidden size-4 text-content-tertiary lg:block ltr:rotate-180" />
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {/* --- The chosen section's settings --- */}
        <div className="min-w-0 space-y-4">
          {active === 'request' && (
            <Panel
              icon={Landmark}
              title="الرد في مجموعة الطلب"
              description="ما يكتبه البوت تحت رسالة التحويل في مجموعة تحويلات بنك — أو في المجموعة التي طُلب فيها — عند الضغط على «تم التنفيذ» أو وصول إشعاره."
              enabled={draft.reply}
            >
              <Row title="الرد على التحويل" description="عند الإيقاف لا يكتب البوت أي رسالة، وتبقى العلامة وحدها إن كانت مفعّلة.">
                <Switch checked={draft.reply} onChange={(reply) => set({ reply })} />
              </Row>
              <Row
                title="إرفاق الإشعار"
                description={
                  draft.receipts === 'none'
                    ? 'يرد بالنص وحده دون صورة الإشعار.'
                    : draft.receipts === 'first'
                      ? 'صورة الإشعار الأول مع النص، حتى لو كان للتحويل أكثر من إشعار.'
                      : 'كل إشعارات التحويل، والنص تحت الأول.'
                }
                disabled={!draft.reply}
              >
                <Segmented
                  value={draft.receipts}
                  onChange={(receipts) => set({ receipts })}
                  options={[
                    ['all', 'كل الإشعارات'],
                    ['first', 'الأول فقط'],
                    ['none', 'بدون إشعار'],
                  ]}
                  disabled={!draft.reply}
                />
              </Row>
              <Row title="نص الرد" description="يظهر تحت الإشعار، أو وحده إن كان الرد بدون إشعار." stacked disabled={!draft.reply}>
                <WordsField value={draft.words} onChange={(words) => set({ words })} disabled={!draft.reply} />
              </Row>
              <Row title="علامة الحالة على رسالة التحويل" description="✅ عند التنفيذ، تتحوّل إلى 👍 عند إرفاق الإشعار.">
                <Switch checked={draft.marks} onChange={(marks) => set({ marks })} />
              </Row>
            </Panel>
          )}

          {active === 'forward' && (
            <Panel
              icon={Users}
              title="الرد في مجموعات التوجيه"
              description="ما يكتبه البوت تحت نسخة الحركة في كل مجموعة تنفيذ وُجّهت إليها، حين يصل إشعار التحويل."
              enabled={draft.forward.reply}
            >
              <Row title="الرد في مجموعات التوجيه" description="عند الإيقاف لا يكتب البوت فيها شيئاً.">
                <Switch checked={draft.forward.reply} onChange={(reply) => setForward({ reply })} />
              </Row>
              <Row title="إرفاق صورة الإشعار" description="عند الإيقاف يرد بالنص وحده." disabled={!draft.forward.reply}>
                <Switch checked={draft.forward.withReceipt} onChange={(withReceipt) => setForward({ withReceipt })} disabled={!draft.forward.reply} />
              </Row>
              <Row title="نص الرد" description="خاص بمجموعات التوجيه، مستقل عن نص مجموعة الطلب." stacked disabled={!draft.forward.reply}>
                <WordsField value={draft.forward.words} onChange={(words) => setForward({ words })} disabled={!draft.forward.reply} />
              </Row>
              <Row title="علامة ✅ على نسخة الحركة" description="تُعلِم المنفّذ أن التحويل أُنجز.">
                <Switch checked={draft.forward.marks} onChange={(marks) => setForward({ marks })} />
              </Row>
            </Panel>
          )}

          {active === 'parts' && (
            <Panel
              icon={SplitSquareHorizontal}
              title="التحويل على دفعات"
              description="حين يصل إشعار بجزء من المبلغ فقط، يمكن للبوت إعلام المجموعة بما حُوّل وما بقي."
              enabled={draft.partNotice}
            >
              <Row title="إعلام المجموعة بالمتبقي" description="رسالة بعد كل دفعة: المحوَّل الآن، والمحوَّل حتى الآن، والمتبقي.">
                <Switch checked={draft.partNotice} onChange={(partNotice) => set({ partNotice })} />
              </Row>
            </Panel>
          )}

          {active === 'inquiry' && (
            <Panel
              icon={HelpCircle}
              title="الاستعلام عن تحويل"
              description="النص الذي يكتبه البوت تحت نسخة الحركة في مجموعة التنفيذ عند الضغط على «هل تم؟» أو حين يسأل المراقب وحده. مواعيد السؤال لكل مجموعة تُضبط من «مراقب التنفيذ»."
              enabled
            >
              <Row title="نص الاستعلام" description="رسالة قصيرة وواضحة يفهمها المنفّذ مباشرة." stacked>
                <textarea
                  rows={2}
                  value={draft.inquiry}
                  onChange={(event) => set({ inquiry: event.target.value })}
                  className="w-full rounded-lg bg-surface px-3 py-2 text-sm ring-1 ring-border-subtle focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </Row>
            </Panel>
          )}

          {/* On a narrower screen the phone follows the settings. */}
          <div className="xl:hidden">
            <Preview section={active} draft={draft} />
          </div>
        </div>

        {/* --- The group as it will read it --- */}
        <aside className="hidden xl:block">
          <div className="sticky top-4">
            <Preview section={active} draft={draft} />
          </div>
        </aside>
      </div>

      {/* --- Save, at hand whenever something changed --- */}
      <div
        className={cn(
          'fixed inset-x-0 bottom-0 z-30 flex justify-center px-4 pb-4 transition duration-300',
          changed ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-6 opacity-0',
        )}
      >
        <div className="flex w-full max-w-xl items-center gap-3 rounded-2xl bg-[#0b2545] px-4 py-3 text-white shadow-[var(--shadow-lg)]">
          <span className="size-2 rounded-full bg-amber-300" />
          <span className="flex-1 text-sm font-semibold">لديك تغييرات لم تُحفظ</span>
          <button type="button" onClick={() => setDraft(saved)} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-white/80 hover:bg-white/10 hover:text-white">
            تجاهل
          </button>
          <Button variant="primary" size="sm" loading={busy} onClick={() => void save()}>
            حفظ التغييرات
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The settings' parts
// ---------------------------------------------------------------------------

function Panel({ icon: Icon, title, description, enabled, children }: { icon: typeof Bot; title: string; description: string; enabled: boolean; children: React.ReactNode }) {
  return (
    <section className="perf-rise overflow-hidden rounded-2xl bg-surface ring-1 ring-border-subtle">
      <header className="flex items-start gap-3 border-b border-border-subtle bg-surface-sunken/50 px-5 py-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface text-primary-text ring-1 ring-border-subtle">
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-black">{title}</h3>
          <p className="mt-0.5 text-xs leading-5 text-content-tertiary">{description}</p>
        </div>
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold',
            enabled ? 'bg-success-subtle text-success-text' : 'bg-surface-sunken text-content-tertiary ring-1 ring-border-subtle',
          )}
        >
          <span className={cn('size-1.5 rounded-full', enabled ? 'bg-success' : 'bg-border-strong')} />
          {enabled ? 'مفعّل' : 'متوقف'}
        </span>
      </header>
      <div className="divide-y divide-border-subtle">{children}</div>
    </section>
  );
}

function Row({ title, description, children, stacked, disabled }: { title: string; description: string; children: React.ReactNode; stacked?: boolean; disabled?: boolean }) {
  return (
    <div className={cn('px-5 py-4', stacked ? 'space-y-2.5' : 'flex flex-wrap items-center gap-x-6 gap-y-2', disabled && 'opacity-50')}>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold">{title}</div>
        <div className="mt-0.5 text-xs leading-5 text-content-tertiary">{description}</div>
      </div>
      <div className={stacked ? '' : 'shrink-0'}>{children}</div>
    </div>
  );
}

function Switch({ checked, onChange, disabled }: { checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
        checked ? 'bg-primary' : 'bg-border-strong',
      )}
    >
      <span className={cn('size-5 rounded-full bg-white shadow-sm transition', checked && 'rtl:-translate-x-5 ltr:translate-x-5')} />
    </button>
  );
}

function Segmented<T extends string>({ value, onChange, options, disabled }: { value: T; onChange: (value: T) => void; options: [T, string][]; disabled?: boolean }) {
  return (
    <div className="inline-flex rounded-lg bg-surface-sunken p-0.5 ring-1 ring-border-subtle" role="radiogroup">
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          disabled={disabled}
          onClick={() => onChange(key)}
          className={cn(
            'rounded-md px-3 py-1.5 text-xs font-bold transition',
            value === key ? 'bg-surface text-content shadow-[var(--shadow-sm)] ring-1 ring-border-subtle' : 'text-content-tertiary hover:text-content-secondary',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function WordsField({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const add = (token: string) => onChange(`${value}${value && !value.endsWith('\n') ? '\n' : ''}${token}`);
  return (
    <div className="space-y-1.5">
      <textarea
        rows={3}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-lg bg-surface px-3 py-2 font-medium leading-6 ring-1 ring-border-subtle focus:outline-none focus:ring-2 focus:ring-primary"
      />
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-content-tertiary">
        <span className="font-semibold">متغيرات:</span>
        {[
          ['{الحساب}', 'رقم الحساب'],
          ['{المبلغ}', 'المبلغ'],
        ].map(([token, label]) => (
          <button
            key={token}
            type="button"
            disabled={disabled}
            onClick={() => add(token!)}
            className="rounded-md bg-surface-sunken px-2 py-0.5 font-bold text-content-secondary ring-1 ring-border-subtle hover:text-primary-text"
            title={`إدراج ${label}`}
          >
            {token}
          </button>
        ))}
        <span className="ms-auto">لا يُكتب اسم الزبون ولا رقم هاتفه.</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The phone: the group as it will read it
// ---------------------------------------------------------------------------

function Preview({ section, draft }: { section: SectionKey; draft: Settings }) {
  const scene = (() => {
    if (section === 'request') {
      const photos = draft.reply ? (draft.receipts === 'none' ? 0 : draft.receipts === 'first' ? 1 : 2) : 0;
      return {
        group: 'تحويلات بنك',
        members: 'موظف بنك، المدير، البوت',
        transfer: { from: 'موظف الواجهة', time: '12:24', mark: draft.marks ? (photos || draft.receipts !== 'none' ? '👍' : '✅') : null },
        reply: draft.reply ? { photos, text: fill(draft.words), time: '12:31' } : null,
      };
    }
    if (section === 'forward') {
      return {
        group: 'مجموعة التنفيذ',
        members: 'المنفّذ، البوت',
        transfer: { from: 'البوت', time: '12:25', mark: draft.forward.marks ? '✅' : null, ours: true },
        reply: draft.forward.reply ? { photos: draft.forward.withReceipt ? 1 : 0, text: fill(draft.forward.words), time: '12:31' } : null,
      };
    }
    if (section === 'parts') {
      return {
        group: 'تحويلات بنك',
        members: 'موظف بنك، المدير، البوت',
        transfer: { from: 'موظف الواجهة', time: '12:24', mark: null },
        reply: draft.partNotice ? { photos: 0, text: '💸 تم تحويل 500 ILS\nالمحوَّل حتى الآن: 500 من 1,250\nالمتبقي: 750 ILS', time: '12:29' } : null,
      };
    }
    return {
      group: 'مجموعة التنفيذ',
      members: 'المنفّذ، البوت',
      transfer: { from: 'البوت', time: '12:25', mark: '❓', ours: true },
      reply: { photos: 0, text: draft.inquiry.trim() || DEFAULT_INQUIRY, time: '12:45' },
    };
  })();

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1 text-[11px] font-bold text-content-tertiary">
        <span>معاينة مباشرة</span>
        <span className="inline-flex items-center gap-1">
          <span className="size-1.5 animate-pulse rounded-full bg-success" /> كما تظهر في واتساب
        </span>
      </div>
      {/* The phone */}
      <div className="mx-auto w-full max-w-[20rem] rounded-[2.2rem] bg-[#111] p-2 shadow-[0_20px_45px_-20px_rgba(0,0,0,0.5)]">
        <div className="overflow-hidden rounded-[1.75rem] bg-[#efe7de] dark:bg-[#0b141a]">
          {/* Status bar */}
          <div className="flex items-center justify-between bg-[#008069] px-5 pb-1 pt-2 text-[10px] font-semibold text-white dark:bg-[#202c33]" dir="ltr">
            <span>12:31</span>
            <span className="h-3.5 w-16 rounded-full bg-black/80" />
            <span>5G ▮▮▮</span>
          </div>
          {/* Chat header */}
          <div className="flex items-center gap-2.5 bg-[#008069] px-3 pb-2.5 text-white dark:bg-[#202c33]">
            <span className="grid size-8 place-items-center rounded-full bg-white/20">
              <Users className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-bold">{scene.group}</div>
              <div className="truncate text-[10px] text-white/75">{scene.members}</div>
            </div>
          </div>
          {/* The conversation */}
          <div
            className="min-h-[24rem] space-y-2.5 px-2.5 py-3"
            style={{
              backgroundImage: 'radial-gradient(rgba(0,0,0,0.035) 1px, transparent 1px)',
              backgroundSize: '14px 14px',
            }}
          >
            <div className="mx-auto w-fit rounded-md bg-white/80 px-2 py-0.5 text-[10px] text-[#54656f] shadow-sm dark:bg-[#182229] dark:text-[#8696a0]">اليوم</div>

            {/* The transfer's message */}
            <Message side={scene.transfer.ours ? 'out' : 'in'} author={scene.transfer.ours ? null : scene.transfer.from} time={scene.transfer.time} reaction={scene.transfer.mark}>
              <div className="space-y-0.5 text-[12px] leading-5">
                <div className="font-bold">🏦 {SAMPLE.name}</div>
                <div dir="ltr" className="text-end font-semibold">
                  {SAMPLE.account}
                </div>
                <div>المبلغ: {SAMPLE.amount}</div>
              </div>
            </Message>

            {/* The bot's answer */}
            {scene.reply ? (
              <Message side="out" time={scene.reply.time} quoted={`🏦 ${SAMPLE.name} · ${SAMPLE.account}`} quotedBy={scene.transfer.ours ? 'أنت' : scene.transfer.from}>
                {scene.reply.photos > 0 && (
                  <div className="space-y-1">
                    {Array.from({ length: scene.reply.photos }).map((_, index) => (
                      <ReceiptImage key={index} second={index > 0} />
                    ))}
                  </div>
                )}
                <p className="whitespace-pre-line text-[12px] leading-5">{scene.reply.text}</p>
              </Message>
            ) : (
              <div className="mx-auto w-fit rounded-md bg-white/70 px-2.5 py-1 text-[10px] text-[#54656f] dark:bg-[#182229] dark:text-[#8696a0]">لا يكتب البوت رسالة</div>
            )}
          </div>
          {/* The typing bar */}
          <div className="flex items-center gap-2 bg-[#f0f2f5] px-2.5 py-2 dark:bg-[#202c33]">
            <div className="h-8 flex-1 rounded-full bg-white px-3 text-[11px] leading-8 text-[#8696a0] dark:bg-[#2a3942]">رسالة</div>
            <span className="grid size-8 place-items-center rounded-full bg-[#00a884] text-white">
              <ArrowLeftRight className="size-3.5" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** One message in the chat: in from a person, or out from the office's number. */
function Message({
  side,
  author,
  time,
  reaction,
  quoted,
  quotedBy,
  children,
}: {
  side: 'in' | 'out';
  author?: string | null;
  time: string;
  reaction?: string | null;
  quoted?: string;
  quotedBy?: string;
  children: React.ReactNode;
}) {
  const out = side === 'out';
  return (
    <div className={cn('flex', out ? 'justify-start' : 'justify-end')}>
      <div
        className={cn(
          'relative max-w-[85%] rounded-lg px-1.5 pb-1 pt-1 text-[#111b21] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] dark:text-[#e9edef]',
          out ? 'rounded-ss-none bg-[#d9fdd3] dark:bg-[#005c4b]' : 'rounded-se-none bg-white dark:bg-[#202c33]',
          reaction && 'mb-3',
        )}
      >
        {author && <div className="px-1 text-[11px] font-bold text-[#1f7aec]">{author}</div>}
        {quoted && (
          <div className="mb-1 overflow-hidden rounded-md border-s-4 border-[#06cf9c] bg-black/5 px-2 py-1 dark:bg-white/5">
            <div className="text-[10px] font-bold text-[#06cf9c]">{quotedBy ?? 'موظف الواجهة'}</div>
            <div className="truncate text-[10px] text-[#667781] dark:text-[#8696a0]">{quoted}</div>
          </div>
        )}
        <div className="px-1">{children}</div>
        <div className="mt-0.5 flex items-center justify-end gap-1 px-1 text-[9.5px] text-[#667781] dark:text-[#8696a0]" dir="ltr">
          <span>{time}</span>
          {out && <CheckCheck className="size-3.5 text-[#53bdeb]" />}
        </div>
        {reaction && (
          <span className={cn('absolute -bottom-3 rounded-full bg-white px-1 text-[12px] leading-5 shadow ring-1 ring-black/5 dark:bg-[#202c33]', out ? 'start-2' : 'end-2')}>
            {reaction}
          </span>
        )}
      </div>
    </div>
  );
}

/** What a bank's receipt looks like at a glance: its header, a tick, the sum. */
function ReceiptImage({ second }: { second?: boolean }) {
  return (
    <div className="w-44 overflow-hidden rounded-md bg-white ring-1 ring-black/10">
      <div className="flex items-center gap-1.5 bg-[#0b3b6f] px-2 py-1 text-[9px] font-bold text-white">
        <Landmark className="size-3" /> {second ? 'إشعار تحويل (2)' : 'إشعار تحويل'}
      </div>
      <div className="space-y-1 px-2 py-2 text-center text-[#111b21]">
        <BadgeCheck className="mx-auto size-5 text-[#16a34a]" />
        <div className="text-[9px] font-bold text-[#16a34a]">تمت العملية بنجاح</div>
        <div className="text-[12px] font-black" dir="ltr">
          {second ? '500.00' : '1,250.00'} ILS
        </div>
        <div className="space-y-0.5 pt-0.5">
          <div className="mx-auto h-1 w-28 rounded bg-black/10" />
          <div className="mx-auto h-1 w-20 rounded bg-black/10" />
        </div>
      </div>
    </div>
  );
}
