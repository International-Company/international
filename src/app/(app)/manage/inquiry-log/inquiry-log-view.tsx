'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api-client';
import { DateRangePicker, keyOf, type DayRange } from '@/ui/date-range-picker';
import { Button, Card, CardBody, CardHeader, EmptyState, Skeleton, StatTile } from '@/ui/primitives';

interface Line {
  at: string;
  chatId: string | null;
  customer: string | null;
  kind: string;
  messages?: number;
  waited?: number | null;
  beforeWork?: boolean;
  late?: boolean;
  text?: string;
}

interface Stretch {
  from: string;
  to: string;
}

interface Log {
  lateMinutes: number;
  messages: number;
  customers: number;
  measured: number;
  averageWait: number | null;
  longestWait: { waited: number; customer: string | null } | null;
  late: number;
  unanswered: { chatId: string; customer: string }[];
  days: { day: string; messages: number; customers: number; first: string; last: string; gap: Stretch | null }[];
  lines: Line[];
  more: boolean;
}

const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const DAY = new Intl.DateTimeFormat('ar-u-nu-latn', { timeZone: 'Asia/Hebron', weekday: 'long', day: 'numeric', month: 'long' });
const DAY_KEY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' });
const clock = (at: string) => CLOCK.format(new Date(at));

/** «أقل من دقيقة», «12 د», «2 س 5 د». */
function span(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'أقل من دقيقة';
  if (minutes < 60) return `${minutes} د`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 48) return `${Math.floor(hours / 24)} يوم`;
  return minutes % 60 ? `${hours} س ${minutes % 60} د` : `${hours} س`;
}

const gapOf = (gap: Stretch | null) =>
  gap ? `${span(new Date(gap.to).getTime() - new Date(gap.from).getTime())} (${clock(gap.from)} إلى ${clock(gap.to)})` : '—';

const WORDS: Record<string, string> = {
  NOTE: 'كتب ملاحظة داخلية على',
  DONE: 'أنهى محادثة',
  PENDING: 'وضع بانتظار العميل محادثة',
  OPEN: 'أعاد فتح محادثة',
  EDITED: 'عدّل رسالة أُرسلت إلى',
  DELETED: 'حذف رسالة أُرسلت إلى',
  CHECKED: 'أرسل للفحص حوالة',
  CONFIRMED: 'أكّد حوالة',
  REJECTED: 'رفض حوالة',
  GROUP_MADE: 'أنشأ قروب',
  GROUP_ADDED: 'أضاف أفراداً إلى قروب',
};

const today = (): DayRange => ({ from: keyOf(new Date()), to: keyOf(new Date()) });

/** One of the inquiries desk over some days: the figures, then everything they did in its time. */
export function InquiryLogView({ staff }: { staff: { id: string; name: string }[] }) {
  const [user, setUser] = useState(staff[0]?.id ?? '');
  const [days, setDays] = useState<DayRange>(today);
  const [log, setLog] = useState<Log | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const asked = useRef(0);

  const load = useCallback(async () => {
    if (!user) return;
    const turn = ++asked.current;
    const last = days.to ?? days.from ?? keyOf(new Date());
    const params = new URLSearchParams({ user, from: days.from ?? last, to: last });
    try {
      const found = await api.get<Log>(`/api/inbox/desk-log?${params}`);
      // Only the last asked: a slow answer for someone else is not shown under this name.
      if (turn !== asked.current) return;
      setLog(found);
      setFailed(null);
    } catch (cause) {
      if (turn !== asked.current) return;
      setLog(null);
      setFailed((cause instanceof ApiError && cause.issues[0]?.message) || 'تعذّر تحميل السجل');
    }
  }, [user, days]);

  useEffect(() => {
    setLog(null);
    setFailed(null);
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 60_000);
    return () => clearInterval(timer);
  }, [load]);

  if (staff.length === 0) {
    return (
      <Card>
        <EmptyState title="لا يوجد موظف استعلامات" description="يظهر هنا من له دور «الاستعلامات» في صفحة الموظفين." />
      </Card>
    );
  }

  const oneDay = log?.days.length === 1 ? log.days[0]! : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <select
          value={user}
          onChange={(event) => setUser(event.target.value)}
          aria-label="الموظف"
          className="h-10 min-w-0 rounded-xl bg-surface px-3 text-sm font-semibold text-content ring-1 ring-border-subtle sm:w-64"
        >
          {staff.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </select>
        <DateRangePicker value={days} onChange={setDays} className="h-10" />
      </div>

      {failed ? (
        <Card className="flex flex-col items-center gap-3 px-4 py-12 text-sm text-content-secondary">
          {failed}
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            إعادة المحاولة
          </Button>
        </Card>
      ) : !log ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((tile) => (
            <Skeleton key={tile} className="h-24 w-full" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="عملاء رد عليهم" value={log.customers} hint={`${log.messages} رسالة`} />
            <StatTile
              label="متوسط سرعة الرد"
              value={log.averageWait === null ? '—' : <bdi dir="rtl">{span(log.averageWait)}</bdi>}
              hint={log.measured ? `من ${log.measured} رد` : 'لا ردود تُقاس'}
            />
            <StatTile label="أطول انتظار" value={log.longestWait ? <bdi dir="rtl">{span(log.longestWait.waited)}</bdi> : '—'} hint={log.longestWait?.customer ?? undefined} />
            <StatTile label="ردود متأخرة" value={log.late} hint={`بعد أكثر من ${log.lateMinutes} د`} />
          </div>
          <p className="text-xs text-content-secondary">
            لا تدخل في القياس رسالة وصلت قبل أول عمل للموظف في ذلك اليوم. والرد من الهاتف مباشرة لا يُنسب لأحد.
          </p>

          {oneDay ? (
            <Card className="grid gap-3 p-4 text-sm sm:grid-cols-3">
              <Fact label="أول رد" value={clock(oneDay.first)} />
              <Fact label="آخر رد" value={clock(oneDay.last)} />
              <Fact label="أطول فترة دون رد" value={gapOf(oneDay.gap)} />
            </Card>
          ) : (
            log.days.length > 1 && <Days days={log.days} />
          )}

          {log.unanswered.length > 0 && (
            <Card>
              <CardHeader
                title={`رسائل بلا رد (${log.unanswered.length})`}
                description="كتب العميل بعد آخر رد، ولم يُرد عليه حتى نهاية الفترة. قد تكون مجرد شكر."
              />
              <CardBody className="flex flex-wrap gap-1.5">
                {log.unanswered.slice(0, 40).map((row) => (
                  <Link
                    key={row.chatId}
                    href={`/manage/inbox?chat=${row.chatId}`}
                    className="inline-flex min-h-9 items-center rounded-full bg-surface-sunken px-3 text-sm text-primary-text ring-1 ring-border-subtle hover:bg-primary-subtle"
                  >
                    <bdi>{row.customer}</bdi>
                  </Link>
                ))}
              </CardBody>
            </Card>
          )}

          <Card className="overflow-hidden">
            <CardHeader title="السجل" description={log.more ? `أول ${log.lines.length} سطر. اختر فترة أقصر لترى الباقي.` : undefined} />
            {log.lines.length === 0 ? (
              <EmptyState title="لا عمل مسجّل في هذه الفترة" />
            ) : (
              <ol>
                {log.lines.map((line, index) => {
                  const before = log.lines[index - 1];
                  const newDay = !before || DAY_KEY.format(new Date(before.at)) !== DAY_KEY.format(new Date(line.at));
                  return (
                    <li key={index}>
                      {newDay && (
                        <p className="border-t border-border-subtle bg-surface-sunken px-4 py-2 text-xs font-semibold text-content-secondary">
                          {DAY.format(new Date(line.at))}
                        </p>
                      )}
                      <Row line={line} />
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-content-secondary">{label}</p>
      <p className="font-semibold tabular-nums text-content">{value}</p>
    </div>
  );
}

function Days({ days }: { days: Log['days'] }) {
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[36rem] text-sm">
        <thead className="bg-surface-sunken text-xs text-content-secondary">
          <tr>
            {['اليوم', 'العملاء', 'الرسائل', 'أول رد', 'آخر رد', 'أطول فترة دون رد'].map((title) => (
              <th key={title} className="px-4 py-2.5 text-start font-medium">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((row) => (
            <tr key={row.day} className="border-t border-border-subtle tabular-nums text-content">
              <td className="whitespace-nowrap px-4 py-3 font-medium">{DAY.format(new Date(row.first))}</td>
              <td className="px-4 py-3">{row.customers}</td>
              <td className="px-4 py-3">{row.messages}</td>
              <td className="px-4 py-3">{clock(row.first)}</td>
              <td className="px-4 py-3">{clock(row.last)}</td>
              <td className="whitespace-nowrap px-4 py-3">{gapOf(row.gap)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Words({ line }: { line: Line }) {
  const customer = line.customer ? <bdi className="font-semibold">{line.customer}</bdi> : 'عميل';
  if (line.kind === 'LOGIN') return 'سجّل الدخول';
  if (line.kind === 'LOGOUT') return 'سجّل الخروج';
  if (line.kind === 'OTHER') return line.text;
  if (line.kind !== 'REPLY') {
    return (
      <>
        {WORDS[line.kind]} {customer}
      </>
    );
  }
  const waited = line.waited ?? null;
  return (
    <>
      {waited === null ? 'كتب إلى' : 'رد على'} {customer}
      {waited !== null && !line.beforeWork && (
        <span className={line.late ? 'font-semibold text-danger-text' : 'text-content-secondary'}> بعد {span(waited)}</span>
      )}
      {line.beforeWork && <span className="text-content-tertiary"> (كتب قبل بداية العمل)</span>}
      {(line.messages ?? 1) > 1 && <span className="text-content-tertiary"> · {line.messages} رسائل</span>}
    </>
  );
}

function Row({ line }: { line: Line }) {
  const inside = (
    <>
      <span className="w-12 shrink-0 tabular-nums text-content-tertiary">{clock(line.at)}</span>
      <span className="min-w-0 flex-1 break-words text-content">
        <Words line={line} />
      </span>
    </>
  );
  const shape = 'flex min-h-11 items-center gap-3 border-t border-border-subtle px-4 py-2.5 text-sm';
  return line.chatId ? (
    <Link href={`/manage/inbox?chat=${line.chatId}`} className={`${shape} hover:bg-surface-sunken`}>
      {inside}
    </Link>
  ) : (
    <div className={shape}>{inside}</div>
  );
}
