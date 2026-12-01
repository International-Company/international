'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  Clock,
  Gauge,
  HelpCircle,
  ImageOff,
  MessageSquareReply,
  PauseCircle,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { wordsMatch } from '@/lib/arabic-search';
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

type Filter = 'all' | 'waiting' | 'late';

const clock = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** "12 د" / "1 س 5 د". */
const span = (minutes: number) => (minutes < 60 ? `${minutes} د` : `${Math.floor(minutes / 60)} س${minutes % 60 ? ` ${minutes % 60} د` : ''}`);

/** Minutes since a moment, counted on the screen between readings. */
const since = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));

/** How far a transfer has gone towards its group's times: calm, due to be asked, or past the time to tell. */
function stateOf(minutes: number, held: Held, rule: Rule): 'ok' | 'due' | 'late' {
  if (rule.alertAfter !== null && minutes >= rule.alertAfter) return 'late';
  if ((rule.askAfter !== null && minutes >= rule.askAfter) || held.askedAt) return 'due';
  return 'ok';
}

const STATE_STYLE = {
  ok: { chip: 'bg-surface-sunken text-content-secondary', bar: 'bg-primary' },
  due: { chip: 'bg-warning-subtle text-warning-text', bar: 'bg-warning' },
  late: { chip: 'bg-danger-subtle text-danger-text', bar: 'bg-danger' },
} as const;

/**
 * مراقب التنفيذ — the groups transfers are passed on to: the ones holding
 * transfers first, each transfer with how long it has waited against its
 * group's own times; the quiet ones after, small. Each group's times are set
 * from its gear.
 */
export function GroupWatch() {
  const { t } = useLocale();
  const toast = useToast();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [loadedAt, setLoadedAt] = useState<number>(Date.now());
  const [now, setNow] = useState<number>(Date.now());
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Group | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<{ groups: Group[] }>('/api/bank/watch')
      .then((result) => {
        setGroups(result.groups);
        setLoadedAt(Date.now());
      })
      .catch(() => setGroups((current) => current ?? []));
  }, []);
  useEffect(() => {
    load();
    const reading = setInterval(load, 30_000);
    // The timers move between readings.
    const ticking = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      clearInterval(reading);
      clearInterval(ticking);
    };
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

  // Each group with its transfers' minutes as of now, the late ones counted.
  const live = useMemo(
    () =>
      (groups ?? []).map((group) => {
        const held = group.waiting
          .map((entry) => {
            const minutes = since(entry.forwardedAt, now);
            return { ...entry, minutes, live: stateOf(minutes, entry, group.rule) };
          })
          .sort((a, b) => b.minutes - a.minutes);
        return { ...group, held, late: held.filter((entry) => entry.live === 'late').length };
      }),
    [groups, now],
  );

  if (groups === null) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-12 rounded-2xl" />
        <div className="grid gap-3 xl:grid-cols-2">
          {[0, 1].map((index) => (
            <Skeleton key={index} className="h-48 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }
  if (groups.length === 0) {
    return <EmptyState title="لا مجموعات تنفيذ" description="اختر مجموعات التنفيذ من «مكتب التنفيذ» أولاً، ثم تظهر هنا." />;
  }

  const totals = {
    waiting: live.reduce((sum, group) => sum + group.held.length, 0),
    late: live.reduce((sum, group) => sum + group.late, 0),
    done: live.reduce((sum, group) => sum + group.doneToday, 0),
    refused: live.reduce((sum, group) => sum + group.refusedToday, 0),
  };
  const timed = live.filter((group) => group.avgMinutesToday !== null && group.doneToday > 0);
  const avg = timed.length
    ? Math.round(timed.reduce((sum, group) => sum + group.avgMinutesToday! * group.doneToday, 0) / timed.reduce((sum, group) => sum + group.doneToday, 0))
    : null;

  const shown = live
    .filter((group) => !query.trim() || wordsMatch(group.name, query))
    .filter((group) => (filter === 'waiting' ? group.held.length > 0 : filter === 'late' ? group.late > 0 : true));
  const busyGroups = shown
    .filter((group) => group.held.length > 0)
    .sort((a, b) => b.late - a.late || b.held.length - a.held.length || a.name.localeCompare(b.name, 'ar'));
  const quiet = shown.filter((group) => group.held.length === 0).sort((a, b) => b.doneToday - a.doneToday || a.name.localeCompare(b.name, 'ar'));

  return (
    <div className="space-y-4">
      {/* --- What to look at, and the day in a line --- */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl bg-surface-sunken p-1" role="tablist">
          {(
            [
              ['all', 'كل المجموعات', live.length],
              ['waiting', 'بالانتظار', totals.waiting],
              ['late', 'متأخرة', totals.late],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              onClick={() => setFilter(key)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition',
                filter === key ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
              )}
            >
              {label}
              <span
                className={cn(
                  'rounded-md px-1.5 tabular-nums',
                  key === 'late' && count > 0 ? 'bg-danger-subtle text-danger-text' : 'bg-surface-sunken text-content-secondary',
                )}
              >
                {count}
              </span>
            </button>
          ))}
        </div>
        <label className="relative min-w-[12rem] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-content-tertiary" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="ابحث عن مجموعة…"
            className="h-9 w-full rounded-xl bg-surface ps-9 pe-3 text-sm ring-1 ring-border-subtle focus:outline-none focus:ring-primary"
          />
        </label>
        <div className="ms-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-content-secondary">
          <Stat icon={CheckCircle2} label="نُفّذت اليوم" value={totals.done} />
          <Stat icon={Gauge} label="متوسط التنفيذ" value={avg !== null ? span(avg) : '—'} />
          <Stat icon={ImageOff} label="إشعارات مرفوضة" value={totals.refused} warn={totals.refused > 0} />
          <span className="inline-flex items-center gap-1.5 text-content-tertiary" title="يتحدّث كل نصف دقيقة">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
              <span className="relative inline-flex size-2 rounded-full bg-success" />
            </span>
            {clock(new Date(loadedAt).toISOString())}
          </span>
        </div>
      </div>

      {/* --- The groups holding transfers --- */}
      {busyGroups.length > 0 ? (
        <div className="grid gap-3 xl:grid-cols-2">
          {busyGroups.map((group, index) => (
            <article
              key={group.id}
              style={{ animationDelay: `${index * 40}ms` }}
              className={cn(
                'perf-rise relative flex flex-col overflow-hidden rounded-2xl bg-surface ring-1',
                group.late > 0 ? 'ring-danger/40' : 'ring-border-subtle',
              )}
            >
              <span className={cn('absolute inset-y-0 start-0 w-1', group.late > 0 ? 'bg-danger' : group.held.some((held) => held.live === 'due') ? 'bg-warning' : 'bg-primary')} />
              <header className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-2 pt-3">
                <h3 className="text-sm font-black">{group.name}</h3>
                <RuleChips rule={group.rule} />
                <button
                  type="button"
                  onClick={() => setEditing(group)}
                  className="ms-auto grid size-8 place-items-center rounded-lg text-content-tertiary hover:bg-surface-sunken hover:text-content"
                  aria-label="إعدادات المراقب"
                  title="إعدادات المراقب"
                >
                  <Settings2 className="size-4" />
                </button>
              </header>
              <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 pb-2 text-[11px] text-content-tertiary">
                <span>
                  بالانتظار <b className="text-content">{group.held.length}</b>
                  {group.waitingSums.length > 0 && (
                    <>
                      {' · '}
                      {group.waitingSums.map((sum, position) => (
                        <b key={sum.currency} className="text-content">
                          {position > 0 ? ' + ' : ''}
                          <Money value={sum.amount} currency={sum.currency} />
                        </b>
                      ))}
                    </>
                  )}
                </span>
                <span>
                  نُفّذت اليوم <b className="text-content">{group.doneToday}</b>
                </span>
                {group.avgMinutesToday !== null && (
                  <span>
                    متوسط <b className="text-content">{span(group.avgMinutesToday)}</b>
                  </span>
                )}
                {group.refusedToday > 0 && <span className="font-bold text-danger-text">{group.refusedToday} إشعار مرفوض اليوم</span>}
              </div>

              <ul className="max-h-[22rem] divide-y divide-border-subtle overflow-y-auto border-t border-border-subtle">
                {group.held.map((held) => {
                  const style = STATE_STYLE[held.live];
                  // The bar runs to the group's last time, or to an hour when it has none.
                  const end = group.rule.alertAfter ?? group.rule.askAfter ?? 60;
                  const fill = Math.min(100, (held.minutes / end) * 100);
                  const askMark = group.rule.askAfter !== null && group.rule.alertAfter !== null ? (group.rule.askAfter / end) * 100 : null;
                  return (
                    <li key={held.key} className="space-y-1.5 px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        <span className={cn('inline-flex min-w-[4.5rem] items-center justify-center gap-1 rounded-lg px-2 py-1 font-black tabular-nums', style.chip)} title={`وُجّهت الساعة ${clock(held.forwardedAt)}`}>
                          <Clock className="size-3" />
                          {span(held.minutes)}
                        </span>
                        <span className="text-sm font-black tabular-nums">
                          <Money value={held.amount} currency={held.currency} />
                        </span>
                        <span className="truncate font-mono text-[11px] font-semibold text-content-tertiary" dir="ltr">
                          {held.name}
                        </span>
                        <span className="ms-auto flex items-center gap-1.5">
                          {held.messageId && (
                            <Button size="sm" variant="secondary" loading={busy === held.key} disabled={busy !== null} onClick={() => void ask(held)}>
                              <HelpCircle className="size-3.5" />
                              {held.askedAt ? 'اسأل مجدداً' : 'هل تم؟'}
                            </Button>
                          )}
                        </span>
                      </div>
                      <div className="relative h-1.5 overflow-hidden rounded-full bg-surface-sunken" title={`وُجّهت الساعة ${clock(held.forwardedAt)}`}>
                        <div className={cn('h-full rounded-full transition-[width] duration-700', style.bar)} style={{ width: `${fill}%` }} />
                        {askMark !== null && <span className="absolute inset-y-0 w-0.5 bg-content-tertiary/50" style={{ insetInlineStart: `${askMark}%` }} />}
                      </div>
                      {(held.paid || held.refused > 0 || held.askedAt) && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {held.paid && (
                            <span className="rounded-md bg-primary-subtle px-1.5 py-0.5 font-bold text-primary-text">
                              وصل <Money value={held.paid} currency={held.currency} />
                            </span>
                          )}
                          {held.refused > 0 && <span className="rounded-md bg-danger-subtle px-1.5 py-0.5 font-bold text-danger-text">{held.refused} إشعار مرفوض</span>}
                          {held.askedAt && (
                            <span className="inline-flex items-center gap-1 text-content-tertiary">
                              <HelpCircle className="size-3" /> سُئل {clock(held.askedAt)}
                              {held.askedBy ? ` · ${held.askedBy}` : ''}
                            </span>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </article>
          ))}
        </div>
      ) : (
        <div className="flex items-center gap-3 rounded-2xl bg-success-subtle/60 px-4 py-3 text-sm ring-1 ring-success/20">
          <CheckCircle2 className="size-5 text-success-text" />
          <span className="font-semibold">{filter === 'late' ? 'لا حركات متأخرة الآن.' : 'لا حركات بانتظار التنفيذ عند أي مجموعة الآن.'}</span>
        </div>
      )}

      {/* --- The quiet groups, small --- */}
      {quiet.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-bold text-content-tertiary">مجموعات بلا حركات معلّقة ({quiet.length})</h3>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {quiet.map((group) => (
              <div key={group.id} className="flex items-center gap-2 rounded-xl bg-surface px-3 py-2 ring-1 ring-border-subtle">
                <span className="size-2 shrink-0 rounded-full bg-success" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold">{group.name}</div>
                  <div className="text-[11px] text-content-tertiary">
                    نُفّذت اليوم {group.doneToday}
                    {group.avgMinutesToday !== null ? ` · متوسط ${span(group.avgMinutesToday)}` : ''}
                    {group.rule.paused ? ' · متوقف' : group.rule.askAfter !== null || group.rule.alertAfter !== null ? ' · مواعيد مضبوطة' : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditing(group)}
                  className="grid size-7 shrink-0 place-items-center rounded-lg text-content-tertiary hover:bg-surface-sunken hover:text-content"
                  aria-label="إعدادات المراقب"
                  title="إعدادات المراقب"
                >
                  <Settings2 className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {editing && <RuleDialog group={editing} busy={busy === editing.id} onSave={(rule) => void save(editing, rule)} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** A group's times, said in a few words beside its name. */
function RuleChips({ rule }: { rule: Rule }) {
  if (rule.paused) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-surface-sunken px-1.5 py-0.5 text-[11px] font-bold text-content-tertiary">
        <PauseCircle className="size-3" /> المراقب متوقف
      </span>
    );
  }
  if (rule.askAfter === null && rule.alertAfter === null && !rule.replyInGroup) {
    return <span className="text-[11px] text-content-tertiary">بلا مواعيد — اضبطها من ⚙️</span>;
  }
  return (
    <span className="flex flex-wrap gap-1 text-[11px]">
      {rule.askAfter !== null && (
        <span className="inline-flex items-center gap-1 rounded-md bg-warning-subtle px-1.5 py-0.5 font-bold text-warning-text">
          <HelpCircle className="size-3" /> يسأل بعد {span(rule.askAfter)}
        </span>
      )}
      {rule.alertAfter !== null && (
        <span className="inline-flex items-center gap-1 rounded-md bg-danger-subtle px-1.5 py-0.5 font-bold text-danger-text">
          <BellRing className="size-3" /> ينبّه بعد {span(rule.alertAfter)}
        </span>
      )}
      {rule.replyInGroup && (
        <span className="inline-flex items-center gap-1 rounded-md bg-primary-subtle px-1.5 py-0.5 font-bold text-primary-text">
          <MessageSquareReply className="size-3" /> يرد على المرفوض
        </span>
      )}
    </span>
  );
}

/** A group's own times, in a window of its own: empty means never by itself. */
function RuleDialog({ group, busy, onSave, onClose }: { group: Group; busy: boolean; onSave: (rule: Rule) => void; onClose: () => void }) {
  const [askAfter, setAskAfter] = useState(group.rule.askAfter?.toString() ?? '');
  const [alertAfter, setAlertAfter] = useState(group.rule.alertAfter?.toString() ?? '');
  const [replyInGroup, setReplyInGroup] = useState(group.rule.replyInGroup);
  const [paused, setPaused] = useState(group.rule.paused);
  const minutes = (text: string) => {
    const value = Number(text.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660)));
    return text.trim() && Number.isFinite(value) && value >= 1 ? Math.min(1440, Math.round(value)) : null;
  };
  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4" role="dialog" aria-modal="true" aria-label={group.name}>
      <button type="button" aria-label="إغلاق" className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={onClose} />
      <div className="animate-in relative w-full max-w-md space-y-4 rounded-2xl bg-surface p-5 shadow-[var(--shadow-lg)] ring-1 ring-border-subtle">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-subtle text-primary-text">
            <Settings2 className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-black">مراقب المجموعة</h3>
            <p className="truncate text-xs text-content-tertiary">{group.name}</p>
          </div>
          <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-lg text-content-tertiary hover:bg-surface-sunken" aria-label="إغلاق">
            <X className="size-4" />
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <MinutesField icon={HelpCircle} label="يسأل «هل تم؟» بعد" value={askAfter} onChange={setAskAfter} hint="يرد البوت تحت الحركة في المجموعة مرة واحدة" />
          <MinutesField icon={BellRing} label="ينبّه المكتب والمدير بعد" value={alertAfter} onChange={setAlertAfter} hint="تنبيه واحد لكل حركة" />
        </div>
        <p className="-mt-1 text-[11px] text-content-tertiary">اترك الخانة فارغة ليبقى ذلك يدوياً.</p>

        <Toggle
          checked={replyInGroup}
          onChange={setReplyInGroup}
          title="الرد في المجموعة على الإشعار المرفوض"
          hint="يكتب البوت تحت الصورة سبب الرفض (حساب آخر، مبلغ أكبر، رقم عملية مستخدم…) دون ذكر اسم الزبون أو رقمه."
        />
        <Toggle checked={paused} onChange={setPaused} title="إيقاف المراقب لهذه المجموعة" hint="تبقى ظاهرة هنا، لكن لا يُسأل فيها ولا يُنبَّه عليها." />

        <div className="flex gap-2 pt-1">
          <Button variant="primary" className="flex-1" loading={busy} onClick={() => onSave({ askAfter: minutes(askAfter), alertAfter: minutes(alertAfter), replyInGroup, paused })}>
            حفظ
          </Button>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
        </div>
      </div>
    </div>
  );
}

function MinutesField({ icon: Icon, label, value, onChange, hint }: { icon: typeof Clock; label: string; value: string; onChange: (value: string) => void; hint: string }) {
  return (
    <label className="space-y-1 text-xs">
      <span className="flex items-center gap-1 font-bold">
        <Icon className="size-3.5" /> {label}
      </span>
      <span className="relative block">
        <input
          inputMode="numeric"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="—"
          className="h-10 w-full rounded-xl bg-surface-sunken pe-14 ps-3 text-sm font-bold tabular-nums ring-1 ring-border-subtle focus:outline-none focus:ring-primary"
        />
        <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-content-tertiary">دقيقة</span>
      </span>
      <span className="block text-[11px] text-content-tertiary">{hint}</span>
    </label>
  );
}

function Toggle({ checked, onChange, title, hint }: { checked: boolean; onChange: (value: boolean) => void; title: string; hint: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-start gap-3 rounded-xl p-2 text-start text-xs hover:bg-surface-sunken"
    >
      <span className={cn('mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition', checked ? 'bg-primary' : 'bg-border-strong')}>
        <span className={cn('size-4 rounded-full bg-white shadow transition', checked ? 'translate-x-0 rtl:-translate-x-4 ltr:translate-x-4' : '')} />
      </span>
      <span>
        <b className="block text-sm">{title}</b>
        <span className="text-content-tertiary">{hint}</span>
      </span>
    </button>
  );
}

function Stat({ icon: Icon, label, value, warn }: { icon: typeof Clock; label: string; value: number | string; warn?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Icon className="size-3.5 text-content-tertiary" />
      {label} <b className={cn('tabular-nums', warn ? 'text-danger-text' : 'text-content')}>{value}</b>
    </span>
  );
}
