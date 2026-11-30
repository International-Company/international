'use client';

import { useCallback, useEffect, useState } from 'react';
import { BarChart3, ChevronLeft, Loader2, Send, Sparkles } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Badge, Button, EmptyState, Skeleton } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import { CountBars, KindBars, ScoreLine, Sparkline } from './audit-charts';
import { AREA_AR, AREA_EN, AREA_KEYS, GRADE_STYLE, MonthPicker, Panel, shortDay, Stat, type Area, type GradeKey } from './month-shared';
import { ScoreRing } from './smart-tab';

interface Grade {
  key: GradeKey;
  ar: string;
}

interface Month {
  month: string;
  totals: {
    deals: number;
    findings: number;
    high: number;
    violations: number;
    score: number | null;
    grade: Grade;
    workedDays: number;
    signedDays: number;
    blindCounts: number;
    blindDiffs: number;
    byArea: Record<Area, number>;
  };
  days: { day: string; deals: number; findings: number; high: number; violations: number; score: number | null; signed: boolean }[];
  tellers: {
    id: string;
    name: string;
    days: number;
    deals: number;
    findings: number;
    high: number;
    violations: number;
    score: number | null;
    grade: Grade;
    byArea: Record<Area, number>;
    daily: { day: string; score: number; deals: number }[];
    blindCounts: number;
    blindDiffs: number;
    notes: number;
  }[];
}

export function MonthlyTab({ month, onMonth, onOpenTeller }: { month: string; onMonth: (month: string) => void; onOpenTeller: (id: string) => void }) {
  const { t, locale } = useLocale();
  const ar = locale !== 'en';
  const toast = useToast();
  const [data, setData] = useState<Month | null>(null);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState<'idle' | 'confirm' | 'busy'>('idle');
  const [sentText, setSentText] = useState<{ text: string; ai: boolean; sent: boolean } | null>(null);

  const load = useCallback(() => {
    setData(null);
    setFailed(false);
    setSentText(null);
    api
      .get<Month>(`/api/internal-audit/month?month=${month}`)
      .then(setData)
      .catch(() => setFailed(true));
  }, [month]);
  useEffect(load, [load]);

  const send = async () => {
    setSending('busy');
    try {
      const result = await api.post<{ sent: boolean; text: string; aiWritten: boolean }>('/api/internal-audit/month', { action: 'send', month });
      setSentText({ text: result.text, ai: result.aiWritten, sent: result.sent });
      toast.success(ar ? 'أُعدّ التقرير الشهري' : 'Month report ready', result.sent ? (ar ? 'وأُرسل للإدارة على واتساب' : 'Sent on WhatsApp') : ar ? 'لم يُرسل على واتساب (الربط أو الأرقام)' : 'Not sent on WhatsApp');
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setSending('idle');
    }
  };

  const tt = data?.totals;
  return (
    <div className="space-y-4">
      {/* --- The month in figures --- */}
      <section className="perf-rise relative overflow-hidden rounded-2xl bg-gradient-to-l from-[#0f172a] via-[#1e3a8a] to-[#0e7490] p-4 text-white shadow-[var(--shadow-md)] sm:p-5">
        <div className="pointer-events-none absolute -end-10 -top-16 size-56 rounded-full bg-white/5 blur-2xl" />
        <div className="relative flex flex-wrap items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-white/10 ring-1 ring-white/20">
            <BarChart3 className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="text-base font-black">{ar ? 'التقرير الشهري' : 'Month report'}</div>
            <div className="text-xs text-white/70">{ar ? 'صحة العمل والملاحظات والتلرات على مدى الشهر' : 'Soundness, findings and tellers over the month'}</div>
          </div>
          <div className="ms-auto">
            <MonthPicker month={month} onChange={onMonth} ar={ar} dark />
          </div>
        </div>
        <div className="relative mt-4 flex flex-wrap items-stretch gap-3">
          <div className="flex items-center gap-3 rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/15">
            {tt?.score != null ? (
              <span className="rounded-full bg-white p-0.5">
                <ScoreRing score={tt.score} size={60} />
              </span>
            ) : (
              <span className="grid size-[60px] place-items-center rounded-full bg-white/10 text-sm">—</span>
            )}
            <div>
              <div className="text-[11px] text-white/70">{ar ? 'صحة عمل المكتب' : 'Office soundness'}</div>
              <div className="text-lg font-black">{tt ? tt.grade.ar : '…'}</div>
            </div>
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:grid-cols-5">
            <Stat dark label={ar ? 'حركة' : 'Deals'} value={tt?.deals ?? '…'} />
            <Stat dark label={ar ? 'ملاحظة (خطيرة)' : 'Findings (serious)'} value={tt ? `${tt.findings} (${tt.high})` : '…'} />
            <Stat dark label={ar ? 'مخالفة' : 'Breaches'} value={tt?.violations ?? '…'} warn={(tt?.violations ?? 0) > 0} />
            <Stat dark label={ar ? 'أيام موقّعة / أيام عمل' : 'Signed / worked days'} value={tt ? `${tt.signedDays}/${tt.workedDays}` : '…'} />
            <Stat dark label={ar ? 'جرد أعمى (بفرق)' : 'Blind counts (off)'} value={tt ? `${tt.blindCounts} (${tt.blindDiffs})` : '…'} warn={(tt?.blindDiffs ?? 0) > 0} />
          </div>
        </div>
      </section>

      {failed && <EmptyState title={t('errors.title')} description={t('errors.generic')} />}
      {!data && !failed && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-sm text-content-tertiary">
            <Loader2 className="size-4 animate-spin" />
            {ar ? 'يجهّز المدقق أيام الشهر… قد يأخذ أول فتح للشهر بعض الوقت.' : 'Preparing the month… the first open may take a while.'}
          </div>
          <div className="grid gap-3 lg:grid-cols-3">
            <Skeleton className="h-64 rounded-2xl lg:col-span-2" />
            <Skeleton className="h-64 rounded-2xl" />
          </div>
        </div>
      )}

      {data && (
        <>
          {data.totals.deals === 0 ? (
            <EmptyState title={ar ? 'لا عمل في هذا الشهر' : 'No work this month'} description="" />
          ) : (
            <>
              <div className="grid gap-3 lg:grid-cols-3">
                <Panel className="lg:col-span-2" title={ar ? 'صحة العمل يوماً بيوم' : 'Soundness by day'} hint={ar ? 'متوسط نسبة صحة الحركات كل يوم — الخط المتقطع عند 90٪' : 'Average soundness of the deals each day'}>
                  <ScoreLine
                    points={data.days.map((day) => ({
                      label: shortDay(day.day),
                      value: day.deals > 0 ? day.score : null,
                      sub: day.deals > 0 ? `${day.deals} ${ar ? 'حركة' : 'deals'} · ${day.findings} ${ar ? 'ملاحظة' : 'findings'}${day.signed ? (ar ? ' · موقّع' : ' · signed') : ''}` : undefined,
                    }))}
                  />
                </Panel>
                <Panel title={ar ? 'الملاحظات حسب النوع' : 'Findings by kind'} hint={ar ? 'مجموع الشهر' : 'Month total'}>
                  <KindBars items={AREA_KEYS.map((area: Area) => ({ label: ar ? AREA_AR[area] : AREA_EN[area], value: data.totals.byArea[area] }))} />
                </Panel>
              </div>
              <Panel title={ar ? 'الملاحظات يوماً بيوم' : 'Findings by day'}>
                <CountBars
                  tone="warning"
                  points={data.days.map((day) => ({
                    label: shortDay(day.day),
                    value: day.findings,
                    sub: `${ar ? 'خطيرة' : 'serious'} ${day.high} · ${ar ? 'مخالفات' : 'breaches'} ${day.violations}`,
                  }))}
                />
              </Panel>

              {/* --- The tellers side by side --- */}
              <Panel title={ar ? 'مقارنة التلرات' : 'Tellers compared'} hint={ar ? 'اضغط على تلر لفتح ملفه الكامل' : 'Open a teller for their file'}>
                <div className="-mx-4 overflow-x-auto px-4">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead>
                      <tr className="border-b border-border-subtle text-start text-[11px] text-content-tertiary">
                        <th className="py-2 text-start font-semibold">#</th>
                        <th className="py-2 text-start font-semibold">{ar ? 'التلر' : 'Teller'}</th>
                        <th className="py-2 text-center font-semibold">{ar ? 'الصحة' : 'Score'}</th>
                        <th className="py-2 text-center font-semibold">{ar ? 'الاتجاه' : 'Trend'}</th>
                        <th className="py-2 text-center font-semibold">{ar ? 'حركات' : 'Deals'}</th>
                        <th className="py-2 text-center font-semibold">{ar ? 'أيام' : 'Days'}</th>
                        <th className="py-2 text-center font-semibold">{ar ? 'ملاحظات' : 'Findings'}</th>
                        <th className="py-2 text-center font-semibold">{ar ? 'خطيرة' : 'Serious'}</th>
                        <th className="py-2 text-center font-semibold">{ar ? 'مخالفات' : 'Breaches'}</th>
                        <th className="py-2 text-center font-semibold">{ar ? 'جرد بفرق' : 'Counts off'}</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {data.tellers.map((teller, index) => (
                        <tr key={teller.id} onClick={() => onOpenTeller(teller.id)} className="cursor-pointer border-b border-border-subtle last:border-0 hover:bg-surface-sunken">
                          <td className="py-2 text-xs font-bold text-content-tertiary tabular-nums">{index + 1}</td>
                          <td className="py-2">
                            <div className="flex items-center gap-2">
                              <span className="font-bold">{teller.name}</span>
                              <span className={cn('rounded-md px-1.5 py-0.5 text-[10px] font-bold', GRADE_STYLE[teller.grade.key])}>{teller.grade.ar}</span>
                            </div>
                          </td>
                          <td className="py-2">
                            <div className="flex justify-center">{teller.score !== null ? <ScoreRing score={teller.score} size={38} /> : '—'}</div>
                          </td>
                          <td className="py-2">
                            <div className="flex justify-center">
                              <Sparkline values={teller.daily.map((day) => day.score)} />
                            </div>
                          </td>
                          <Num value={teller.deals} />
                          <Num value={teller.days} />
                          <Num value={teller.findings} />
                          <Num value={teller.high} tone={teller.high > 0 ? 'warn' : undefined} />
                          <Num value={teller.violations} tone={teller.violations > 0 ? 'bad' : undefined} />
                          <Num value={teller.blindDiffs} tone={teller.blindDiffs > 0 ? 'warn' : undefined} />
                          <td className="py-2 text-content-tertiary">
                            <ChevronLeft className="size-4 ltr:rotate-180" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </>
          )}

          {/* --- Sent to management --- */}
          <section className="rounded-2xl bg-surface p-4 ring-1 ring-border-subtle">
            <div className="flex flex-wrap items-center gap-3">
              <span className="grid size-9 place-items-center rounded-xl bg-primary-subtle text-primary-text">
                <Send className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-black">{ar ? 'التقرير الشهري للإدارة' : 'Month report for management'}</div>
                <div className="text-xs text-content-tertiary">
                  {ar
                    ? 'يكتب الذكاء الاصطناعي خلاصة الشهر من الأرقام، وتُرسل مع الأرقام لأرقام المدراء على واتساب — بلا أسماء الزبائن.'
                    : "The AI sums the month up from the figures; sent to the managers' WhatsApp."}
                </div>
              </div>
              {sending === 'confirm' ? (
                <div className="flex gap-2">
                  <Button onClick={send}>{ar ? 'تأكيد الإرسال' : 'Confirm'}</Button>
                  <Button variant="secondary" onClick={() => setSending('idle')}>
                    {t('common.cancel')}
                  </Button>
                </div>
              ) : (
                <Button onClick={() => setSending('confirm')} loading={sending === 'busy'} disabled={data.totals.deals === 0}>
                  <Send className="size-4" />
                  {ar ? 'إرسال للإدارة' : 'Send to management'}
                </Button>
              )}
            </div>
            {sentText && (
              <div className="mt-3 space-y-2">
                <div className="flex gap-2">
                  {sentText.ai && (
                    <Badge tone="primary">
                      <Sparkles className="me-1 inline size-3.5" />
                      {ar ? 'خلاصة بالذكاء الاصطناعي' : 'AI summary'}
                    </Badge>
                  )}
                  <Badge tone={sentText.sent ? 'success' : 'warning'}>{sentText.sent ? (ar ? 'أُرسل' : 'Sent') : ar ? 'لم يُرسل' : 'Not sent'}</Badge>
                </div>
                <p className="whitespace-pre-line rounded-xl bg-surface-sunken p-3 text-sm leading-7">{sentText.text.replace(/\*/g, '')}</p>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Num({ value, tone }: { value: number; tone?: 'warn' | 'bad' }) {
  return (
    <td className="py-2 text-center">
      <span className={cn('font-bold tabular-nums', tone === 'bad' ? 'text-danger-text' : tone === 'warn' ? 'text-warning-text' : value === 0 ? 'text-content-tertiary' : '')}>{value}</span>
    </td>
  );
}
