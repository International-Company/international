'use client';

import { useCallback, useEffect, useState } from 'react';
import { BellRing, CheckCircle2, Clock, Eye, Gauge, HelpCircle, ImageOff, PauseCircle, Settings2, Timer } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Money } from '@/ui/display';
import { Button, EmptyState, Skeleton } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';

interface Rule {
  askAfter: number | null;
  alertAfter: number | null;
  replyInGroup: boolean;
  paused: boolean;
}

interface Held {
  key: string;
  name: string;
  amount: string;
  currency: string;
  forwardedAt: string;
  minutes: number;
  askedAt: string | null;
  askedBy: string | null;
  paid: string | null;
  refused: number;
  messageId: string | null;
  state: 'ok' | 'asked' | 'late';
}

interface Group {
  id: string;
  name: string;
  rule: Rule;
  waiting: Held[];
  waitingSums: { currency: string; amount: string }[];
  doneToday: number;
  avgMinutesToday: number | null;
  refusedToday: number;
}

const clock = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** "12 د" / "1 س 5 د". */
const span = (minutes: number) => (minutes < 60 ? `${minutes} د` : `${Math.floor(minutes / 60)} س${minutes % 60 ? ` ${minutes % 60} د` : ''}`);

/** How long it has waited against its group's times: calm, asked, past the time to tell. */
function tone(held: Held, rule: Rule) {
  if (held.state === 'late') return 'late';
  if (rule.askAfter !== null && held.minutes >= rule.askAfter) return 'due';
  if (held.state === 'asked') return 'due';
  return 'ok';
}

/**
 * مراقب التنفيذ — every group transfers are passed on to, side by side: what
 * it holds now and for how long, what was asked of it, which receipts were
 * refused, and how it did today. Each group's own times are set on its card.
 */
export function GroupWatch() {
  const { t } = useLocale();
  const toast = useToast();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<{ groups: Group[] }>('/api/bank/watch')
      .then((result) => setGroups(result.groups))
      .catch(() => setGroups((current) => current ?? []));
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const failure = (cause: unknown) =>
    toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));

  const ask = async (held: Held) => {
    if (!held.messageId) return;
    setBusy(held.key);
    try {
      await api.post(`/api/bank/groups/messages/${held.messageId}/inquire`, {});
      toast.success('سُئل عنها في المجموعة');
      load();
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };

  const save = async (group: Group, rule: Rule) => {
    setBusy(group.id);
    try {
      await api.post('/api/bank/watch', { groupId: group.id, rule });
      toast.success('حُفظت إعدادات المجموعة');
      setEditing(null);
      load();
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };

  if (groups === null) {
    return (
      <div className="grid gap-3 lg:grid-cols-2">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-56 rounded-2xl" />
        ))}
      </div>
    );
  }
  if (groups.length === 0) {
    return <EmptyState title="لا مجموعات تنفيذ" description="اختر مجموعات التنفيذ من «مكتب التنفيذ» أولاً، ثم تظهر هنا." />;
  }

  const waiting = groups.reduce((sum, group) => sum + group.waiting.length, 0);
  const late = groups.reduce((sum, group) => sum + group.waiting.filter((held) => held.state === 'late').length, 0);
  const done = groups.reduce((sum, group) => sum + group.doneToday, 0);
  const refused = groups.reduce((sum, group) => sum + group.refusedToday, 0);

  return (
    <div className="space-y-3">
      {/* --- All the groups at a glance --- */}
      <section className="perf-rise relative overflow-hidden rounded-2xl bg-gradient-to-l from-[#0f172a] via-[#1e3a8a] to-[#0369a1] p-4 text-white shadow-[var(--shadow-md)]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-white/10 ring-1 ring-white/20">
            <Eye className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="text-base font-black">مراقب التنفيذ</div>
            <div className="text-xs text-white/70">ما عند كل مجموعة الآن، ومنذ متى، وما حدث بإشعاراتها — يتحدّث كل نصف دقيقة</div>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Figure label="بانتظار التنفيذ" value={waiting} />
          <Figure label="متأخرة" value={late} warn={late > 0} />
          <Figure label="نُفّذت اليوم" value={done} />
          <Figure label="إشعارات مرفوضة اليوم" value={refused} warn={refused > 0} />
        </div>
      </section>

      <div className="grid gap-3 xl:grid-cols-2">
        {groups.map((group, index) => (
          <article
            key={group.id}
            style={{ animationDelay: `${index * 50}ms` }}
            className={cn(
              'perf-rise flex flex-col rounded-2xl bg-surface ring-1',
              group.waiting.some((held) => held.state === 'late') ? 'ring-danger/40' : 'ring-border-subtle',
            )}
          >
            {/* The group, its times and its day */}
            <header className="flex flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-3">
              <h3 className="text-sm font-black">{group.name}</h3>
              {group.rule.paused && (
                <span className="inline-flex items-center gap-1 rounded-md bg-surface-sunken px-1.5 py-0.5 text-[11px] font-bold text-content-tertiary">
                  <PauseCircle className="size-3" /> متوقف
                </span>
              )}
              <span className="text-[11px] text-content-tertiary">
                {group.rule.askAfter !== null ? `يسأل بعد ${span(group.rule.askAfter)}` : 'لا سؤال تلقائي'}
                {' · '}
                {group.rule.alertAfter !== null ? `ينبّه بعد ${span(group.rule.alertAfter)}` : 'لا تنبيه تلقائي'}
              </span>
              <button
                type="button"
                onClick={() => setEditing(editing === group.id ? null : group.id)}
                className="ms-auto grid size-8 place-items-center rounded-lg text-content-tertiary ring-1 ring-border-subtle hover:bg-surface-sunken hover:text-content"
                aria-label="إعدادات المراقب"
                title="إعدادات المراقب"
              >
                <Settings2 className="size-4" />
              </button>
            </header>

            {editing === group.id && <RuleForm group={group} busy={busy === group.id} onSave={(rule) => void save(group, rule)} onCancel={() => setEditing(null)} />}

            <div className="grid grid-cols-4 gap-px bg-border-subtle text-center">
              <Mini icon={Timer} label="بالانتظار" value={group.waiting.length} />
              <Mini icon={CheckCircle2} label="نُفّذت اليوم" value={group.doneToday} />
              <Mini icon={Gauge} label="متوسط التنفيذ" value={group.avgMinutesToday !== null ? span(group.avgMinutesToday) : '—'} />
              <Mini icon={ImageOff} label="مرفوضة اليوم" value={group.refusedToday} warn={group.refusedToday > 0} />
            </div>

            {/* What it holds now */}
            {group.waiting.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-content-tertiary">لا حركات بانتظار التنفيذ عند هذه المجموعة.</p>
            ) : (
              <ul className="max-h-80 divide-y divide-border-subtle overflow-y-auto">
                {group.waiting.map((held) => {
                  const state = tone(held, group.rule);
                  return (
                    <li key={held.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs">
                      <span
                        className={cn(
                          'inline-flex min-w-[4.5rem] items-center justify-center gap-1 rounded-lg px-2 py-1 font-black tabular-nums',
                          state === 'late'
                            ? 'bg-danger-subtle text-danger-text'
                            : state === 'due'
                              ? 'bg-warning-subtle text-warning-text'
                              : 'bg-surface-sunken text-content-secondary',
                        )}
                        title={`وُجّهت الساعة ${clock(held.forwardedAt)}`}
                      >
                        <Clock className="size-3" />
                        {span(held.minutes)}
                      </span>
                      <span className="font-black tabular-nums">
                        <Money value={held.amount} currency={held.currency} />
                      </span>
                      <span className="truncate font-semibold text-content-secondary">{held.name}</span>
                      {held.paid && (
                        <span className="rounded-md bg-primary-subtle px-1.5 py-0.5 font-bold text-primary-text">
                          وصل <Money value={held.paid} currency={held.currency} />
                        </span>
                      )}
                      {held.refused > 0 && (
                        <span className="rounded-md bg-danger-subtle px-1.5 py-0.5 font-bold text-danger-text">{held.refused} إشعار مرفوض</span>
                      )}
                      {held.askedAt && (
                        <span className="inline-flex items-center gap-1 text-content-tertiary" title={held.askedBy ?? ''}>
                          <HelpCircle className="size-3" /> سُئل {clock(held.askedAt)}
                          {held.askedBy ? ` · ${held.askedBy}` : ''}
                        </span>
                      )}
                      {held.messageId && (
                        <Button size="sm" variant="ghost" className="ms-auto" loading={busy === held.key} disabled={busy !== null} onClick={() => void ask(held)}>
                          {held.askedAt ? 'اسأل مجدداً' : 'هل تم؟'}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {group.waitingSums.length > 0 && (
              <footer className="mt-auto border-t border-border-subtle px-4 py-2 text-[11px] text-content-tertiary">
                المجموع بالانتظار:{' '}
                {group.waitingSums.map((sum, position) => (
                  <span key={sum.currency} className="font-bold text-content-secondary">
                    {position > 0 ? ' + ' : ''}
                    <Money value={sum.amount} currency={sum.currency} />
                  </span>
                ))}
              </footer>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

/** A group's own times: empty means never by itself. */
function RuleForm({ group, busy, onSave, onCancel }: { group: Group; busy: boolean; onSave: (rule: Rule) => void; onCancel: () => void }) {
  const [askAfter, setAskAfter] = useState(group.rule.askAfter?.toString() ?? '');
  const [alertAfter, setAlertAfter] = useState(group.rule.alertAfter?.toString() ?? '');
  const [replyInGroup, setReplyInGroup] = useState(group.rule.replyInGroup);
  const [paused, setPaused] = useState(group.rule.paused);
  const minutes = (text: string) => {
    const value = Number(text.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660)));
    return text.trim() && Number.isFinite(value) && value >= 1 ? Math.min(1440, Math.round(value)) : null;
  };
  return (
    <div className="space-y-3 border-b border-border-subtle bg-surface-sunken/60 px-4 py-3 text-xs">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="flex items-center gap-1 font-bold">
            <HelpCircle className="size-3.5" /> يسأل «هل تم؟» في المجموعة بعد (دقيقة)
          </span>
          <input
            inputMode="numeric"
            value={askAfter}
            onChange={(event) => setAskAfter(event.target.value)}
            placeholder="فارغ = لا يسأل وحده"
            className="h-9 w-full rounded-lg bg-surface px-3 text-sm ring-1 ring-border-subtle focus:outline-none focus:ring-primary"
          />
        </label>
        <label className="space-y-1">
          <span className="flex items-center gap-1 font-bold">
            <BellRing className="size-3.5" /> ينبّه موظف البنك والمدير بعد (دقيقة)
          </span>
          <input
            inputMode="numeric"
            value={alertAfter}
            onChange={(event) => setAlertAfter(event.target.value)}
            placeholder="فارغ = لا ينبّه وحده"
            className="h-9 w-full rounded-lg bg-surface px-3 text-sm ring-1 ring-border-subtle focus:outline-none focus:ring-primary"
          />
        </label>
      </div>
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={replyInGroup} onChange={(event) => setReplyInGroup(event.target.checked)} className="mt-0.5 size-4 accent-[var(--primary)]" />
        <span>
          <b>الرد في المجموعة على الإشعار المرفوض</b>
          <span className="block text-content-tertiary">يكتب البوت تحت الصورة سبب الرفض (حساب آخر، مبلغ أكبر، رقم عملية مستخدم…) دون ذكر اسم الزبون أو رقمه.</span>
        </span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={paused} onChange={(event) => setPaused(event.target.checked)} className="mt-0.5 size-4 accent-[var(--primary)]" />
        <span>
          <b>إيقاف المراقب لهذه المجموعة</b>
          <span className="block text-content-tertiary">تبقى ظاهرة هنا، لكن لا يُسأل فيها ولا يُنبَّه عليها.</span>
        </span>
      </label>
      <div className="flex gap-2">
        <Button size="sm" loading={busy} onClick={() => onSave({ askAfter: minutes(askAfter), alertAfter: minutes(alertAfter), replyInGroup, paused })}>
          حفظ
        </Button>
        <Button size="sm" variant="secondary" onClick={onCancel}>
          إلغاء
        </Button>
      </div>
    </div>
  );
}

function Figure({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className={cn('rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/15', warn && 'bg-amber-400/25 ring-amber-200/40')}>
      <div className="text-2xl font-black tabular-nums leading-none">{value}</div>
      <div className="mt-1 text-[11px] text-white/75">{label}</div>
    </div>
  );
}

function Mini({ icon: Icon, label, value, warn }: { icon: typeof Timer; label: string; value: number | string; warn?: boolean }) {
  return (
    <div className="bg-surface px-2 py-2">
      <div className={cn('flex items-center justify-center gap-1 text-sm font-black tabular-nums', warn && 'text-danger-text')}>
        <Icon className="size-3.5 text-content-tertiary" />
        {value}
      </div>
      <div className="text-[10px] text-content-tertiary">{label}</div>
    </div>
  );
}
