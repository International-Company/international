'use client';

import { useEffect, useState } from 'react';
import { ClipboardList, Loader2, MessagesSquare, OctagonAlert, UserRound, Wrench } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { Badge, EmptyState, Skeleton } from '@/ui/primitives';
import { cn } from '@/ui/utils';
import { CountBars, KindBars, ScoreLine } from './audit-charts';
import { AREA_AR, AREA_EN, AREA_KEYS, figure, GRADE_STYLE, MonthPicker, Panel, shortDay, Stat, UNIT, type Area, type GradeKey } from './month-shared';
import { ScoreRing } from './smart-tab';

interface Grade {
  key: GradeKey;
  ar: string;
}

interface File {
  id: string;
  name: string;
  month: string;
  totals: {
    days: number;
    deals: number;
    reversed: number;
    findings: number;
    high: number;
    violations: number;
    fixed: number;
    sound: number;
    score: number | null;
    grade: Grade;
    byArea: Record<Area, number>;
    volume: { currency: string; amount: string }[];
    auditedDays: number;
  };
  days: { day: string; deals: number; findings: number; high: number; score: number | null }[];
  breaches: { day: string; code: string; title: string; severity: string; verdict: string; note: string | null; by: string }[];
  counts: { id: string; kind: string; status: string; at: string; hasDifference: boolean; lines: { currency: string; difference: string }[]; note: string | null }[];
  notes: { id: string; at: string; status: string; note: string | null; reply: string | null; reference: string | null }[];
}

interface Roster {
  tellers: { id: string; name: string; score: number | null; grade: Grade; deals: number }[];
}

export function ProfilesTab({ month, onMonth, teller, onTeller }: { month: string; onMonth: (month: string) => void; teller: string | null; onTeller: (id: string) => void }) {
  const { locale } = useLocale();
  const ar = locale !== 'en';
  const [roster, setRoster] = useState<Roster | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setRoster(null);
    api
      .get<Roster>(`/api/internal-audit/month?month=${month}`)
      .then((found) => {
        setRoster(found);
        if (!teller && found.tellers[0]) onTeller(found.tellers[0].id);
      })
      .catch(() => setRoster({ tellers: [] }));
    // The roster follows the month; the teller is chosen from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  useEffect(() => {
    if (!teller) return;
    let live = true;
    setLoading(true);
    api
      .get<File>(`/api/internal-audit/month?month=${month}&tellerId=${encodeURIComponent(teller)}`)
      .then((found) => live && setFile(found))
      .catch(() => live && setFile(null))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [teller, month]);

  const tt = file?.totals;
  return (
    <div className="space-y-4">
      {/* --- Which teller, which month --- */}
      <div className="flex flex-wrap items-center gap-2">
        <MonthPicker month={month} onChange={onMonth} ar={ar} />
        <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
          {roster === null ? (
            <Skeleton className="h-10 w-64 rounded-xl" />
          ) : roster.tellers.length === 0 ? (
            <span className="text-sm text-content-tertiary">{ar ? 'لا تلرات عملوا في هذا الشهر' : 'No tellers worked this month'}</span>
          ) : (
            roster.tellers.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => onTeller(row.id)}
                aria-pressed={teller === row.id}
                className={cn(
                  'inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-bold ring-1 transition',
                  teller === row.id ? 'bg-primary-subtle text-primary-text ring-primary/40' : 'bg-surface ring-border-subtle hover:bg-surface-sunken',
                )}
              >
                {row.name}
                {row.score !== null && <span className={cn('rounded-md px-1.5 text-[11px] tabular-nums', GRADE_STYLE[row.grade.key])}>{row.score}٪</span>}
              </button>
            ))
          )}
        </div>
      </div>

      {!teller ? null : !file || (loading && file.id !== teller) ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-sm text-content-tertiary">
            <Loader2 className="size-4 animate-spin" />
            {ar ? 'يفتح ملف التلر…' : 'Opening the file…'}
          </div>
          <Skeleton className="h-40 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      ) : (
        <>
          {/* --- The teller in figures --- */}
          <section className="perf-rise rounded-2xl bg-surface p-4 ring-1 ring-border-subtle sm:p-5">
            <div className="flex flex-wrap items-center gap-4">
              {tt?.score != null ? <ScoreRing score={tt.score} size={76} /> : (
                <span className="grid size-[76px] place-items-center rounded-full bg-surface-sunken">
                  <UserRound className="size-8 text-content-tertiary" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-black">{file.name}</h2>
                  {tt && <span className={cn('rounded-lg px-2 py-0.5 text-xs font-black', GRADE_STYLE[tt.grade.key])}>{tt.grade.ar}</span>}
                </div>
                <p className="text-xs text-content-tertiary">
                  {ar ? 'ملف التلر لشهر' : 'File for'} {month} · {ar ? 'دُقّق كاملاً في' : 'fully audited on'} {tt?.auditedDays ?? 0} {ar ? 'يوم' : 'days'}
                </p>
                {tt && tt.volume.length > 0 && (
                  <p className="mt-1 text-xs font-semibold text-content-secondary" dir="ltr">
                    {tt.volume.slice(0, 4).map((sum) => `${figure(sum.amount)} ${UNIT[sum.currency] ?? sum.currency}`).join(' · ')}
                  </p>
                )}
              </div>
            </div>
            {tt && (
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
                <Stat label={ar ? 'حركة' : 'Deals'} value={tt.deals} />
                <Stat label={ar ? 'يوم عمل' : 'Days'} value={tt.days} />
                <Stat label={ar ? 'محذوفة' : 'Reversed'} value={tt.reversed} />
                <Stat label={ar ? 'ملاحظة' : 'Findings'} value={tt.findings} />
                <Stat label={ar ? 'خطيرة' : 'Serious'} value={tt.high} warn={tt.high > 0} />
                <Stat label={ar ? 'مخالفة' : 'Breaches'} value={tt.violations} warn={tt.violations > 0} />
                <Stat label={ar ? 'خطأ صُحّح' : 'Put right'} value={tt.fixed} />
                <Stat label={ar ? 'جرد بفرق' : 'Counts off'} value={`${file.counts.filter((count) => count.hasDifference).length}/${file.counts.length}`} warn={file.counts.some((count) => count.hasDifference)} />
              </div>
            )}
          </section>

          <div className="grid gap-3 lg:grid-cols-3">
            <Panel className="lg:col-span-2" title={ar ? 'صحة العمل يوماً بيوم' : 'Soundness by day'}>
              <ScoreLine
                points={file.days.map((day) => ({
                  label: shortDay(day.day),
                  value: day.score,
                  sub: day.deals > 0 ? `${day.deals} ${ar ? 'حركة' : 'deals'} · ${day.findings} ${ar ? 'ملاحظة' : 'findings'}` : undefined,
                }))}
              />
            </Panel>
            <Panel title={ar ? 'نوع الملاحظات' : 'Findings by kind'}>
              <KindBars items={AREA_KEYS.map((area: Area) => ({ label: ar ? AREA_AR[area] : AREA_EN[area], value: file.totals.byArea[area] }))} />
            </Panel>
          </div>
          <Panel title={ar ? 'الحركات يوماً بيوم' : 'Deals by day'}>
            <CountBars points={file.days.map((day) => ({ label: shortDay(day.day), value: day.deals, sub: `${day.findings} ${ar ? 'ملاحظة' : 'findings'}` }))} />
          </Panel>

          <div className="grid gap-3 lg:grid-cols-3">
            {/* Breaches and mistakes */}
            <Panel title={ar ? 'المخالفات والأخطاء' : 'Breaches and mistakes'} hint={ar ? 'ما حكم عليه المشرف في المدقق الذكي' : 'As judged in the smart audit'}>
              {file.breaches.length === 0 ? (
                <Empty text={ar ? 'لا مخالفات ولا أخطاء هذا الشهر' : 'None this month'} />
              ) : (
                <ul className="space-y-1.5">
                  {file.breaches.map((row, index) => (
                    <li key={`${row.day}-${index}`} className="rounded-xl bg-surface-sunken px-3 py-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        {row.verdict === 'VIOLATION' ? <OctagonAlert className="size-3.5 text-danger-text" /> : <Wrench className="size-3.5 text-primary-text" />}
                        <span className="font-bold">{row.title}</span>
                        <span className="ms-auto tabular-nums text-content-tertiary">{shortDay(row.day)}</span>
                      </div>
                      {row.note && <div className="mt-0.5 text-content-secondary">{row.note}</div>}
                      <div className="mt-0.5 text-[10px] text-content-tertiary">
                        {row.verdict === 'VIOLATION' ? (ar ? 'مخالفة' : 'Breach') : ar ? 'خطأ صُحّح' : 'Put right'} · {row.by}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            {/* Blind counts */}
            <Panel title={ar ? 'الجرد الأعمى' : 'Blind counts'}>
              {file.counts.length === 0 ? (
                <Empty text={ar ? 'لا جرد هذا الشهر' : 'No counts this month'} />
              ) : (
                <ul className="space-y-1.5">
                  {file.counts.map((count) => (
                    <li key={count.id} className="rounded-xl bg-surface-sunken px-3 py-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <ClipboardList className={cn('size-3.5', count.hasDifference ? 'text-warning-text' : 'text-success-text')} />
                        <span className="font-bold">{count.kind === 'SURPRISE' ? (ar ? 'جرد مفاجئ' : 'Surprise') : ar ? 'جرد نهاية اليوم' : 'Routine'}</span>
                        <Badge tone={count.hasDifference ? 'warning' : 'success'}>{count.hasDifference ? (ar ? 'بفرق' : 'Off') : ar ? 'مطابق' : 'Matched'}</Badge>
                        <span className="ms-auto tabular-nums text-content-tertiary">{shortDay(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' }).format(new Date(count.at)))}</span>
                      </div>
                      {count.lines.length > 0 && (
                        <div className="mt-0.5 text-content-secondary" dir="ltr">
                          {count.lines
                            .map((line) => {
                              const value = Number(BigInt(line.difference)) / 1e8;
                              return `${value > 0 ? (ar ? 'نقص' : 'short') : ar ? 'زيادة' : 'over'} ${Math.abs(value).toLocaleString('en-US')} ${UNIT[line.currency] ?? line.currency}`;
                            })
                            .join(' · ')}
                        </div>
                      )}
                      {count.note && <div className="mt-0.5 text-content-tertiary">{count.note}</div>}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            {/* Review notes */}
            <Panel title={ar ? 'ملاحظات المراجعة وردوده' : 'Review notes and replies'}>
              {file.notes.length === 0 ? (
                <Empty text={ar ? 'لا ملاحظات هذا الشهر' : 'No notes this month'} />
              ) : (
                <ul className="space-y-1.5">
                  {file.notes.map((note) => (
                    <li key={note.id} className="rounded-xl bg-surface-sunken px-3 py-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <MessagesSquare className="size-3.5 text-primary-text" />
                        {note.reference && (
                          <span className="font-mono font-bold" dir="ltr">
                            {note.reference}
                          </span>
                        )}
                        <span className="ms-auto tabular-nums text-content-tertiary">{shortDay(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' }).format(new Date(note.at)))}</span>
                      </div>
                      {note.note && <div className="mt-0.5 font-semibold">{note.note}</div>}
                      <div className={cn('mt-0.5', note.reply ? 'text-content-secondary' : 'text-warning-text')}>
                        {note.reply ? `${ar ? 'ردّه:' : 'Reply:'} ${note.reply}` : ar ? 'لم يردّ بعد' : 'No reply yet'}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </>
      )}
      {teller === null && roster && roster.tellers.length === 0 && <EmptyState title={ar ? 'لا ملفات لهذا الشهر' : 'No files this month'} description="" />}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-xl bg-surface-sunken px-3 py-4 text-center text-xs text-content-tertiary">{text}</p>;
}
