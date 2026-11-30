'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Banknote,
  Brain,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileSignature,
  Gauge,
  Loader2,
  OctagonAlert,
  ReceiptText,
  RotateCcw,
  Send,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Badge, Button, EmptyState, Skeleton } from '@/ui/primitives';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';

type Area = 'DUPLICATE' | 'AMOUNT' | 'RATE' | 'RECEIPT';
type Severity = 'HIGH' | 'MEDIUM' | 'LOW';
type Verdict = 'OK' | 'FIXED' | 'VIOLATION';
type Check = 'ok' | 'warn' | 'fail' | 'na';
type Word = { verdict: Verdict; note: string | null; by: string; at: string } | null;

interface Brief {
  typeAr: string;
  customer: string | null;
  gave: string;
  took: string;
  rate: string | null;
  board: string | null;
  payout: string | null;
  intake: string | null;
  receipt: { paid: string; total: string; count: number; whole: boolean } | null;
  reversed: boolean;
}

interface Finding {
  key: string;
  code: string;
  area: Area;
  severity: Severity;
  tellerId: string | null;
  tellerName: string;
  refKind: 'deal' | 'request';
  refId: string;
  reference: string;
  at: string;
  title: string;
  explain: string;
  href: string | null;
  verdict: Word;
  brief?: Brief;
}

interface Issue {
  key: string;
  title: string;
  severity: Severity;
  explain: string;
  verdict: Word;
}

interface DealRow {
  id: string;
  reference: string;
  at: string;
  href: string;
  brief: Brief;
  checks: Record<Area, Check>;
  issues: Issue[];
  score: number | null;
}

interface Stamp {
  score: number;
  deals: number;
  clean: number;
  by: string;
  at: string;
}

interface TellerLine {
  id: string;
  name: string;
  deals: number;
  reversed: number;
  volume: { currency: string; amount: string }[];
  findings: number;
  high: number;
  violations: number;
  audit?: Stamp | null;
}

interface Audit {
  day: string;
  figures: {
    deals: number;
    reversed: number;
    transfers: number;
    receipts: number;
    findings: number;
    high: number;
    decided: number;
    byArea: Record<Area, number>;
    verdicts: Record<Verdict, number>;
  };
  tellers: TellerLine[];
  findings: Finding[];
  missing: number;
  report: { signedBy: string; signedAt: string; sentAt: string | null; summary: string; aiWritten: boolean } | null;
}

interface SignedDay {
  day: string;
  signedBy: string;
  signedAt: string;
  sent: boolean;
  findings: number;
  violations: number;
  deals: number;
}

/** One line of the list: a deal (or a bank request) as recorded, with what was found on it. */
interface Line {
  key: string;
  reference: string;
  at: string;
  href: string | null;
  teller: string | null;
  brief: Brief | null;
  issues: Issue[];
  checks: Record<Area, Check> | null;
  score: number | null;
}

const AREAS: { key: Area; icon: typeof Copy; ar: string; en: string; hint: string }[] = [
  { key: 'DUPLICATE', icon: Copy, ar: 'التكرار', en: 'Repeats', hint: 'حركات مكررة وإشعار لأكثر من تحويل' },
  { key: 'AMOUNT', icon: Banknote, ar: 'المبالغ', en: 'Amounts', hint: 'مبالغ لا تطابق سعرها أو أجزاءها' },
  { key: 'RATE', icon: Gauge, ar: 'أسعار الصرف', en: 'Rates', hint: 'أسعار أعطت الزبون أكثر من اللوحة' },
  { key: 'RECEIPT', icon: ReceiptText, ar: 'إشعارات الواتساب', en: 'Receipts', hint: 'إشعارات البنك مقابل التحويلات' },
];

const SEVERITY_CHIP: Record<Severity, string> = {
  HIGH: 'bg-danger-subtle text-danger-text ring-danger/30',
  MEDIUM: 'bg-warning-subtle text-warning-text ring-warning/30',
  LOW: 'bg-surface-sunken text-content-secondary ring-border-subtle',
};

const VERDICT: Record<Verdict, { ar: string; en: string; tone: 'success' | 'primary' | 'danger'; icon: typeof CheckCircle2 }> = {
  OK: { ar: 'سليمة', en: 'Sound', tone: 'success', icon: CheckCircle2 },
  FIXED: { ar: 'صُحّحت', en: 'Put right', tone: 'primary', icon: Wrench },
  VIOLATION: { ar: 'مخالفة', en: 'Breach', tone: 'danger', icon: OctagonAlert },
};

const UNIT: Record<string, string> = { ILS: '₪', USD: '$', JOD: 'د.أ', EUR: '€', USDT: 'USDT' };
const figure = (scaled: string) => (Number(BigInt(scaled)) / 1e8).toLocaleString('en-US', { maximumFractionDigits: 0 });
const hebronToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' }).format(new Date());
const shift = (day: string, by: number) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + by);
  return date.toISOString().slice(0, 10);
};
const clock = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
const scoreTone = (score: number) => (score >= 90 ? 'text-success-text' : score >= 60 ? 'text-warning-text' : 'text-danger-text');
const scoreStroke = (score: number) => (score >= 90 ? 'stroke-success' : score >= 60 ? 'stroke-warning' : 'stroke-danger');

export function SmartTab() {
  const { t, locale } = useLocale();
  const ar = locale !== 'en';
  const toast = useToast();
  const [day, setDay] = useState(hebronToday);
  // Opened on a day by a link: the alert of a signed day opens that day.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('day');
    if (asked && /^\d{4}-\d{2}-\d{2}$/.test(asked)) setDay(asked);
  }, []);
  const [data, setData] = useState<Audit | null>(null);
  const [failed, setFailed] = useState(false);
  const [area, setArea] = useState<Area | null>(null);
  const [teller, setTeller] = useState<string | null>(null);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [signing, setSigning] = useState<'idle' | 'confirm' | 'busy'>('idle');
  const [signed, setSigned] = useState<SignedDay[]>([]);
  /** The chosen teller's whole day, deal by deal, once audited. */
  const [rows, setRows] = useState<DealRow[] | null>(null);
  const [auditing, setAuditing] = useState(false);

  const load = useCallback(
    (quiet = false) => {
      if (!quiet) setData(null);
      setFailed(false);
      api
        .get<Audit>(`/api/internal-audit/smart?day=${day}`)
        .then(setData)
        .catch(() => setFailed(true));
    },
    [day],
  );
  useEffect(() => load(), [load]);
  useEffect(() => {
    setTeller(null);
    setRows(null);
  }, [day]);
  const loadSigned = useCallback(() => {
    api
      .get<SignedDay[]>('/api/internal-audit/smart?days=1')
      .then(setSigned)
      .catch(() => setSigned([]));
  }, []);
  useEffect(loadSigned, [loadSigned]);

  const chosen = data?.tellers.find((line) => line.id === teller) ?? null;
  const stamp = chosen?.audit ?? null;
  const canAudit = Boolean(teller && !teller.startsWith('name:'));

  // A teller already audited: their day opens deal by deal.
  const loadRows = useCallback(() => {
    if (!teller || !canAudit) return;
    api
      .get<{ rows: DealRow[] }>(`/api/internal-audit/smart?day=${day}&tellerId=${encodeURIComponent(teller)}`)
      .then((result) => setRows(result.rows))
      .catch(() => setRows(null));
  }, [day, teller, canAudit]);
  useEffect(() => {
    setRows(null);
    if (stamp) loadRows();
    // Only when the teller or the stamp changes, not on every reload of the day.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teller, stamp?.at]);

  const failure = (cause: unknown) =>
    toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));

  const refresh = () => {
    load(true);
    if (rows) loadRows();
  };

  /** The word given on every open finding of a line at once; a breach carries its note. */
  const decide = async (line: Line, verdict: Verdict, note: string | null) => {
    setBusy(line.key);
    try {
      for (const issue of line.issues.filter((entry) => !entry.verdict)) {
        await api.post('/api/internal-audit/smart', { action: 'decide', day, key: issue.key, verdict, note });
      }
      refresh();
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };
  const undo = async (line: Line) => {
    setBusy(line.key);
    try {
      for (const issue of line.issues.filter((entry) => entry.verdict)) {
        await api.post('/api/internal-audit/smart', { action: 'undo', day, key: issue.key });
      }
      refresh();
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };
  const auditNow = async () => {
    if (!teller) return;
    setAuditing(true);
    try {
      const result = await api.post<{ rows: DealRow[] }>('/api/internal-audit/smart', { action: 'auditTeller', day, tellerId: teller });
      setRows(result.rows);
      load(true);
    } catch (cause) {
      failure(cause);
    } finally {
      setAuditing(false);
    }
  };
  const sign = async () => {
    setSigning('busy');
    try {
      const result = await api.post<{ ok: boolean; sent: boolean }>('/api/internal-audit/smart', { action: 'sign', day });
      toast.success(
        ar ? 'وُقّع التقرير وسُلّم للإدارة' : 'Signed and handed over',
        result.sent ? (ar ? 'وأُرسل الملخص على واتساب' : 'The summary went on WhatsApp') : ar ? 'لم يُرسل على واتساب (الربط أو الأرقام)' : 'Not sent on WhatsApp',
      );
      load();
      loadSigned();
    } catch (cause) {
      failure(cause);
    } finally {
      setSigning('idle');
    }
  };

  // The findings, one line a deal.
  const lines = useMemo<Line[]>(() => {
    const picked = (data?.findings ?? []).filter(
      (finding) => (!area || finding.area === area) && (!teller || (finding.tellerId ?? `name:${finding.tellerName}`) === teller),
    );
    const byRef = new Map<string, Line>();
    for (const finding of picked) {
      const key = `${finding.refKind}:${finding.refId}`;
      const line = byRef.get(key) ?? {
        key,
        reference: finding.reference,
        at: finding.at,
        href: finding.href,
        teller: finding.tellerName,
        brief: finding.brief ?? null,
        issues: [],
        checks: null,
        score: null,
      };
      line.issues.push({ key: finding.key, title: finding.title, severity: finding.severity, explain: finding.explain, verdict: finding.verdict });
      byRef.set(key, line);
    }
    return [...byRef.values()].filter((line) => !onlyOpen || line.issues.some((issue) => !issue.verdict));
  }, [data, area, teller, onlyOpen]);

  // The audited teller's day, one line a deal.
  const dealLines = useMemo<Line[] | null>(() => {
    if (!rows) return null;
    return rows
      .filter((row) => (!area || row.issues.length > 0) && (!onlyOpen || row.issues.some((issue) => !issue.verdict)))
      .filter((row) => !area || row.checks[area] === 'warn' || row.checks[area] === 'fail' || row.issues.length === 0)
      .map((row) => ({
        key: `deal:${row.id}`,
        reference: row.reference,
        at: row.at,
        href: row.href,
        teller: null,
        brief: row.brief,
        issues: row.issues,
        checks: row.checks,
        score: row.score,
      }))
      .sort((a, b) => (a.score ?? 101) - (b.score ?? 101) || a.at.localeCompare(b.at));
  }, [rows, area, onlyOpen]);

  const isToday = day === hebronToday();
  const locked = Boolean(data?.report);
  const f = data?.figures;
  const progress = f && f.findings > 0 ? Math.round((f.decided / f.findings) * 100) : 100;
  const shown = dealLines ?? lines;

  return (
    <div className="space-y-4">
      {/* --- The day and its figures --- */}
      <section className="perf-rise relative overflow-hidden rounded-2xl bg-gradient-to-l from-[#0f172a] via-[#1e3a8a] to-[#4338ca] p-4 text-white shadow-[var(--shadow-md)] sm:p-5">
        <div className="pointer-events-none absolute -end-10 -top-16 size-56 rounded-full bg-white/5 blur-2xl" />
        <div className="relative flex flex-wrap items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-white/10 ring-1 ring-white/20">
            <Brain className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="text-base font-black">{ar ? 'المدقق الذكي' : 'Smart audit'}</div>
            <div className="text-xs text-white/70">{ar ? 'تكرار — مبالغ — أسعار — إشعارات الواتساب' : 'Repeats — amounts — rates — receipts'}</div>
          </div>
          <div className="ms-auto flex items-center gap-1 rounded-xl bg-white/10 p-1 ring-1 ring-white/15">
            <button type="button" className="grid size-8 place-items-center rounded-lg hover:bg-white/15" onClick={() => setDay(shift(day, -1))} aria-label="−1">
              <ChevronRight className="size-4 ltr:rotate-180" />
            </button>
            <input
              type="date"
              value={day}
              max={hebronToday()}
              onChange={(event) => event.target.value && setDay(event.target.value)}
              className="h-8 rounded-lg bg-transparent px-2 text-sm font-bold text-white [color-scheme:dark]"
            />
            <button
              type="button"
              disabled={isToday}
              className="grid size-8 place-items-center rounded-lg hover:bg-white/15 disabled:opacity-40"
              onClick={() => setDay(shift(day, 1))}
              aria-label="+1"
            >
              <ChevronLeft className="size-4 ltr:rotate-180" />
            </button>
          </div>
        </div>
        <div className="relative mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Band label={ar ? 'حركة دُقّقت' : 'Deals'} value={f?.deals} />
          <Band label={ar ? 'تحويل بنكي / إشعار' : 'Transfers / receipts'} value={f ? `${f.transfers} / ${f.receipts}` : undefined} />
          <Band label={ar ? 'ملاحظة' : 'Findings'} value={f?.findings} />
          <Band label={ar ? 'خطيرة بلا حكم' : 'Serious, open'} value={data?.missing} warn={(data?.missing ?? 0) > 0} />
        </div>
        {f && f.findings > 0 && (
          <div className="relative mt-3">
            <div className="flex items-center justify-between text-[11px] text-white/75">
              <span>{ar ? 'تقدّم التدقيق' : 'Progress'}</span>
              <span className="tabular-nums">
                {f.decided}/{f.findings}
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/15">
              <div className="h-full rounded-full bg-emerald-300 transition-[width] duration-500" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}
      </section>

      {failed && <EmptyState title={t('errors.title')} description={t('errors.generic')} />}

      {!data && !failed ? (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((index) => (
              <Skeleton key={index} className="h-24 rounded-2xl" />
            ))}
          </div>
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-20 rounded-xl" />
          ))}
        </div>
      ) : data ? (
        <>
          {/* --- The four questions --- */}
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {AREAS.map(({ key, icon: Icon, ar: nameAr, en, hint }, index) => {
              const count = data.figures.byArea[key];
              const open = data.findings.filter((finding) => finding.area === key && !finding.verdict).length;
              const active = area === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setArea(active ? null : key)}
                  aria-pressed={active}
                  style={{ animationDelay: `${index * 60}ms` }}
                  className={cn(
                    'perf-rise group rounded-2xl bg-surface p-3 text-start ring-1 transition hover:shadow-[var(--shadow-sm)]',
                    active ? 'ring-2 ring-primary' : 'ring-border-subtle',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'grid size-9 place-items-center rounded-xl',
                        count === 0 ? 'bg-success-subtle text-success-text' : open > 0 ? 'bg-warning-subtle text-warning-text' : 'bg-primary-subtle text-primary-text',
                      )}
                    >
                      {count === 0 ? <BadgeCheck className="size-5" /> : <Icon className="size-5" />}
                    </span>
                    <span className="text-2xl font-black tabular-nums">{count}</span>
                    {open > 0 && (
                      <span className="ms-auto rounded-md bg-warning-subtle px-1.5 text-[11px] font-bold text-warning-text">
                        {open} {ar ? 'مفتوحة' : 'open'}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 text-sm font-bold">{ar ? nameAr : en}</div>
                  <div className="text-[11px] leading-4 text-content-tertiary">{count === 0 ? (ar ? 'لا شيء — سليم' : 'Clean') : hint}</div>
                </button>
              );
            })}
          </div>

          {/* --- The tellers --- */}
          {data.tellers.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
              <TellerCard active={!teller} onClick={() => setTeller(null)} title={ar ? 'كل التلرات' : 'All tellers'} line={null} ar={ar} />
              {data.tellers.map((line) => (
                <TellerCard key={line.id} active={teller === line.id} onClick={() => setTeller(teller === line.id ? null : line.id)} title={line.name} line={line} ar={ar} />
              ))}
            </div>
          )}

          {/* --- The chosen teller: their whole day audited --- */}
          {chosen && canAudit && (
            <section className="perf-rise flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-3 ring-1 ring-border-subtle sm:p-4">
              {stamp ? <ScoreRing score={stamp.score} size={56} /> : (
                <span className="grid size-14 place-items-center rounded-2xl bg-primary-subtle text-primary-text">
                  <Brain className="size-7" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-black">
                  {stamp ? (ar ? `نسبة صحة عمل ${chosen.name}: ${stamp.score}٪` : `${chosen.name}: ${stamp.score}% sound`) : ar ? `تدقيق يوم ${chosen.name} كاملاً` : `Audit ${chosen.name}'s whole day`}
                </div>
                <div className="text-xs text-content-tertiary">
                  {stamp
                    ? ar
                      ? `${stamp.deals} حركة — ${stamp.clean} سليمة 100٪ — ${stamp.deals - stamp.clean} تحتاج نظر · دقّقه ${stamp.by} ${clock(stamp.at)}`
                      : `${stamp.deals} deals — ${stamp.clean} clean · by ${stamp.by}`
                    : ar
                      ? `يمرّ المدقق على كل حركات التلر (${chosen.deals}) في التكرار والمبالغ والأسعار والإشعارات، ويعطي كل حركة نسبة صحة.`
                      : 'Every deal through the four questions, each given its soundness.'}
                </div>
              </div>
              {!locked && (
                <Button onClick={auditNow} loading={auditing} variant={stamp ? 'secondary' : 'primary'}>
                  {auditing ? null : stamp ? <RotateCcw className="size-4" /> : <Brain className="size-4" />}
                  {stamp ? (ar ? 'إعادة التدقيق' : 'Audit again') : ar ? 'تدقيق' : 'Audit'}
                </Button>
              )}
            </section>
          )}
          {auditing && !rows && (
            <div className="flex items-center gap-2 rounded-xl bg-primary-subtle px-3 py-2 text-sm font-semibold text-primary-text">
              <Loader2 className="size-4 animate-spin" />
              {ar ? 'يدقق المدقق الذكي كل الحركات…' : 'Auditing every deal…'}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button
              type="button"
              onClick={() => setOnlyOpen(!onlyOpen)}
              aria-pressed={onlyOpen}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold ring-1',
                onlyOpen ? 'bg-primary-subtle text-primary-text ring-primary/30' : 'text-content-secondary ring-border-subtle hover:bg-surface-sunken',
              )}
            >
              {ar ? 'بلا حكم فقط' : 'Open only'}
            </button>
            <span className="text-xs text-content-tertiary">
              {shown.length} {dealLines ? (ar ? 'حركة' : 'deals') : ar ? 'حركة عليها ملاحظات' : 'with findings'}
            </span>
            {data.figures.reversed > 0 && (
              <span className="ms-auto text-xs text-content-tertiary">
                {ar ? `حُذفت ${data.figures.reversed} حركة اليوم — راجعها في «المراجعة اليومية»` : `${data.figures.reversed} deals reversed`}
              </span>
            )}
          </div>

          {/* --- The lines --- */}
          {shown.length === 0 ? (
            <EmptyState
              title={data.figures.findings === 0 ? (ar ? 'يوم سليم' : 'A clean day') : ar ? 'لا شيء بهذا التصفية' : 'Nothing under this filter'}
              description={
                data.figures.findings === 0
                  ? ar
                    ? 'لم يجد المدقق تكراراً ولا خطأً في المبالغ ولا الأسعار ولا الإشعارات.'
                    : 'No repeats, sums, rates or receipts to question.'
                  : ''
              }
            />
          ) : (
            <div className="space-y-1.5">
              {shown.map((line, index) => (
                <DealLine
                  key={line.key}
                  line={line}
                  index={index}
                  ar={ar}
                  locked={locked}
                  busy={busy === line.key}
                  onDecide={(verdict, note) => decide(line, verdict, note)}
                  onUndo={() => undo(line)}
                />
              ))}
            </div>
          )}

          {/* --- Signed and handed to management --- */}
          <section className="rounded-2xl bg-surface p-4 ring-1 ring-border-subtle">
            {data.report ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="grid size-9 place-items-center rounded-xl bg-success-subtle text-success-text">
                    <FileSignature className="size-5" />
                  </span>
                  <div>
                    <div className="text-sm font-black">{ar ? 'سُلّم التقرير للإدارة' : 'Handed to management'}</div>
                    <div className="text-xs text-content-tertiary">
                      {ar ? 'وقّعه' : 'Signed by'} {data.report.signedBy} ·{' '}
                      {new Date(data.report.signedAt).toLocaleString(ar ? 'ar-EG' : 'en-GB', { timeZone: 'Asia/Hebron' })}
                    </div>
                  </div>
                  <span className="ms-auto flex items-center gap-2">
                    {data.report.aiWritten && (
                      <Badge tone="primary">
                        <Sparkles className="me-1 inline size-3.5" />
                        {ar ? 'ملخص بالذكاء الاصطناعي' : 'AI summary'}
                      </Badge>
                    )}
                    <Badge tone={data.report.sentAt ? 'success' : 'warning'}>
                      <Send className="me-1 inline size-3.5" />
                      {data.report.sentAt ? (ar ? 'أُرسل على واتساب' : 'Sent on WhatsApp') : ar ? 'لم يُرسل على واتساب' : 'Not sent'}
                    </Badge>
                  </span>
                </div>
                <p className="whitespace-pre-line rounded-xl bg-surface-sunken p-3 text-sm leading-7">{data.report.summary}</p>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <span className="grid size-9 place-items-center rounded-xl bg-primary-subtle text-primary-text">
                  <FileSignature className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-black">{ar ? 'التوقيع والتسليم للإدارة' : 'Sign and hand over'}</div>
                  <div className="text-xs text-content-tertiary">
                    {data.missing > 0
                      ? ar
                        ? `بقيت ${data.missing} ملاحظة خطيرة بلا حكم — احكم عليها أولاً.`
                        : `${data.missing} serious findings still open.`
                      : ar
                        ? 'يُحفظ اليوم كما هو مع أحكامك، ويُكتب ملخص للإدارة ويُرسل على واتساب. بعد التوقيع لا يُعدَّل.'
                        : 'The day is kept as it is, summarised and sent on WhatsApp. It cannot be changed afterwards.'}
                  </div>
                </div>
                {signing === 'confirm' ? (
                  <div className="flex gap-2">
                    <Button onClick={sign}>{ar ? 'تأكيد التوقيع' : 'Confirm'}</Button>
                    <Button variant="secondary" onClick={() => setSigning('idle')}>
                      {t('common.cancel')}
                    </Button>
                  </div>
                ) : (
                  <Button onClick={() => setSigning('confirm')} disabled={data.missing > 0} loading={signing === 'busy'}>
                    <FileSignature className="size-4" />
                    {ar ? 'توقيع وتسليم' : 'Sign and hand over'}
                  </Button>
                )}
              </div>
            )}
          </section>
        </>
      ) : null}

      {/* --- The days already handed over --- */}
      {signed.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-black text-content-secondary">{ar ? 'التقارير المسلّمة للإدارة' : 'Reports handed over'}</h3>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {signed.map((row) => (
              <button
                key={row.day}
                type="button"
                onClick={() => setDay(row.day)}
                className={cn(
                  'flex items-center gap-3 rounded-xl bg-surface p-3 text-start ring-1 transition hover:bg-surface-sunken',
                  row.day === day ? 'ring-primary' : 'ring-border-subtle',
                )}
              >
                <FileSignature className={cn('size-5 shrink-0', row.violations > 0 ? 'text-danger-text' : 'text-success-text')} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold tabular-nums">{row.day}</div>
                  <div className="truncate text-xs text-content-tertiary">
                    {row.signedBy} · {row.deals} {ar ? 'حركة' : 'deals'} · {row.findings} {ar ? 'ملاحظة' : 'findings'}
                  </div>
                </div>
                {row.violations > 0 && (
                  <Badge tone="danger">
                    {row.violations} {ar ? 'مخالفة' : 'breaches'}
                  </Badge>
                )}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** A deal as the teller recorded it, in one compact line, with what was found on it and the word on it. */
function DealLine({
  line,
  index,
  ar,
  locked,
  busy,
  onDecide,
  onUndo,
}: {
  line: Line;
  index: number;
  ar: boolean;
  locked: boolean;
  busy: boolean;
  onDecide: (verdict: Verdict, note: string | null) => void;
  onUndo: () => void;
}) {
  const [breach, setBreach] = useState(false);
  const [note, setNote] = useState('');
  const brief = line.brief;
  const open = line.issues.filter((issue) => !issue.verdict);
  const decided = line.issues.filter((issue) => issue.verdict);
  const worst = open.some((issue) => issue.severity === 'HIGH') ? 'HIGH' : open.some((issue) => issue.severity === 'MEDIUM') ? 'MEDIUM' : open.length ? 'LOW' : null;
  const breached = decided.some((issue) => issue.verdict?.verdict === 'VIOLATION');

  return (
    <article
      style={{ animationDelay: `${Math.min(index, 15) * 25}ms` }}
      className={cn(
        'perf-rise relative overflow-hidden rounded-xl bg-surface px-3 py-2 ps-4 ring-1',
        worst === 'HIGH' ? 'ring-danger/35' : 'ring-border-subtle',
        brief?.reversed && 'opacity-60',
      )}
    >
      <span
        className={cn(
          'absolute inset-y-0 start-0 w-1',
          worst === 'HIGH' ? 'bg-danger' : worst === 'MEDIUM' ? 'bg-warning' : worst === 'LOW' ? 'bg-border-strong' : breached ? 'bg-danger' : 'bg-success',
        )}
      />
      <div className="flex items-center gap-3">
        {line.score !== null ? <ScoreRing score={line.score} size={40} /> : line.checks && <span className="w-10 text-center text-[10px] text-content-tertiary">{ar ? 'محذوفة' : 'undone'}</span>}

        <div className="min-w-0 flex-1 space-y-1">
          {/* Who, when, what kind */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            {brief && <span className="rounded-md bg-surface-sunken px-1.5 py-0.5 font-bold text-content-secondary">{brief.typeAr}</span>}
            <span className="font-mono font-bold" dir="ltr">
              {line.reference}
            </span>
            <span className="text-content-tertiary">{clock(line.at)}</span>
            {line.teller && <span className="text-content-tertiary">· {line.teller}</span>}
            {brief?.customer && <span className="truncate font-semibold text-content-secondary">· {brief.customer}</span>}
            {brief?.reversed && <Badge tone="neutral">{ar ? 'محذوفة' : 'Reversed'}</Badge>}
          </div>

          {/* The deal as recorded */}
          {brief && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
              <span className="inline-flex items-center gap-1.5 font-black tabular-nums">
                {brief.gave !== '—' && (
                  <>
                    <span>{brief.gave}</span>
                    <ArrowLeft className="size-3.5 text-content-tertiary ltr:rotate-180" />
                  </>
                )}
                <span>{brief.took}</span>
              </span>
              {brief.rate && (
                <span className="text-xs text-content-secondary">
                  {ar ? 'السعر' : 'Rate'} <b className="tabular-nums text-content">{brief.rate}</b>
                  {brief.board && brief.board !== brief.rate && (
                    <span className="text-content-tertiary">
                      {' '}
                      ({ar ? 'اللوحة' : 'board'} <span className="tabular-nums">{brief.board}</span>)
                    </span>
                  )}
                </span>
              )}
              {brief.intake && <span className="text-xs text-content-secondary">{ar ? 'استلام:' : 'In:'} {brief.intake}</span>}
              {brief.payout && <span className="truncate text-xs text-content-secondary">{ar ? 'تسليم:' : 'Out:'} {brief.payout}</span>}
              {brief.receipt && (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-bold',
                    brief.receipt.whole ? 'bg-success-subtle text-success-text' : 'bg-warning-subtle text-warning-text',
                  )}
                >
                  <ReceiptText className="size-3" />
                  {brief.receipt.count === 0 ? (ar ? 'بلا إشعار' : 'No receipt') : `${brief.receipt.paid} / ${brief.receipt.total}`}
                </span>
              )}
            </div>
          )}

          {/* The four checks, and what was found */}
          {(line.checks || line.issues.length > 0) && (
            <div className="flex flex-wrap items-center gap-1">
              {line.checks &&
                !brief?.reversed &&
                AREAS.map(({ key, icon: Icon, ar: nameAr, en }) => {
                  const state = line.checks![key];
                  if (state === 'na') return null;
                  return (
                    <span
                      key={key}
                      title={ar ? nameAr : en}
                      className={cn(
                        'grid size-6 place-items-center rounded-md',
                        state === 'ok' ? 'bg-success-subtle text-success-text' : state === 'warn' ? 'bg-warning-subtle text-warning-text' : 'bg-danger-subtle text-danger-text',
                      )}
                    >
                      <Icon className="size-3.5" />
                    </span>
                  );
                })}
              {line.issues.map((issue) => (
                <span
                  key={issue.key}
                  title={issue.explain}
                  className={cn(
                    'inline-flex cursor-help items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-bold ring-1',
                    issue.verdict
                      ? issue.verdict.verdict === 'VIOLATION'
                        ? 'bg-danger-subtle text-danger-text ring-danger/30'
                        : 'bg-success-subtle text-success-text ring-success/30 line-through decoration-1'
                      : SEVERITY_CHIP[issue.severity],
                  )}
                >
                  {issue.title}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* The word on it */}
        <div className="flex shrink-0 flex-col items-end gap-1">
          {line.href && (
            <a href={line.href} target="_blank" rel="noreferrer" className="grid size-7 place-items-center rounded-lg text-content-tertiary hover:bg-surface-sunken hover:text-primary-text" title={ar ? 'فتح' : 'Open'}>
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </div>
      </div>

      {line.issues.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5">
          {decided.length > 0 && (
            <span className="me-auto inline-flex items-center gap-1.5 text-[11px] text-content-tertiary">
              {[...new Set(decided.map((issue) => issue.verdict!.verdict))].map((verdict) => (
                <Badge key={verdict} tone={VERDICT[verdict].tone}>
                  {ar ? VERDICT[verdict].ar : VERDICT[verdict].en}
                </Badge>
              ))}
              {decided[0]?.verdict?.by}
              {decided.find((issue) => issue.verdict?.note)?.verdict?.note && <b className="text-content-secondary">— {decided.find((issue) => issue.verdict?.note)!.verdict!.note}</b>}
              {!locked && (
                <button type="button" onClick={onUndo} disabled={busy} className="inline-flex items-center gap-0.5 hover:text-content">
                  <RotateCcw className="size-3" />
                  {ar ? 'تراجع' : 'Undo'}
                </button>
              )}
            </span>
          )}
          {!locked && open.length > 0 && !breach && (
            <>
              <MiniButton icon={CheckCircle2} tone="text-success-text" label={ar ? 'سليمة' : 'Sound'} disabled={busy} onClick={() => onDecide('OK', null)} />
              <MiniButton icon={Wrench} tone="text-primary-text" label={ar ? 'صُحّحت' : 'Put right'} disabled={busy} onClick={() => onDecide('FIXED', null)} />
              <MiniButton icon={OctagonAlert} tone="text-danger-text" label={ar ? 'مخالفة' : 'Breach'} disabled={busy} onClick={() => setBreach(true)} />
              {busy && <Loader2 className="size-4 animate-spin text-content-tertiary" />}
            </>
          )}
          {!locked && breach && (
            <div className="flex w-full items-center gap-1.5">
              <input
                autoFocus
                value={note}
                onChange={(event) => setNote(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && note.trim()) {
                    onDecide('VIOLATION', note.trim());
                    setBreach(false);
                    setNote('');
                  }
                  if (event.key === 'Escape') setBreach(false);
                }}
                placeholder={ar ? 'ما المخالفة؟ (مطلوب)' : 'What was the breach? (required)'}
                className="h-8 min-w-0 flex-1 rounded-lg bg-surface-sunken px-2.5 text-xs ring-1 ring-border-subtle focus:outline-none focus:ring-danger"
              />
              <Button
                size="sm"
                variant="danger"
                disabled={!note.trim() || busy}
                onClick={() => {
                  onDecide('VIOLATION', note.trim());
                  setBreach(false);
                  setNote('');
                }}
              >
                {ar ? 'حفظ' : 'Save'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setBreach(false)}>
                ✕
              </Button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function MiniButton({ icon: Icon, tone, label, disabled, onClick }: { icon: typeof CheckCircle2; tone: string; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-bold text-content-secondary ring-1 ring-border-subtle transition hover:bg-surface-sunken disabled:opacity-50"
    >
      <Icon className={cn('size-3.5', tone)} />
      {label}
    </button>
  );
}

/** How sound, as a ring: green from 90, amber from 60, red below. */
export function ScoreRing({ score, size }: { score: number; size: number }) {
  const stroke = size >= 50 ? 5 : 4;
  const radius = (size - stroke) / 2;
  const length = 2 * Math.PI * radius;
  return (
    <span className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }} title={`${score}%`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} className="stroke-border-subtle" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - score / 100)}
          className={cn('transition-[stroke-dashoffset] duration-700', scoreStroke(score))}
        />
      </svg>
      <span
        className={cn(
          'absolute font-black tabular-nums tracking-tighter',
          size >= 50 ? 'text-sm' : score === 100 ? 'text-[9.5px]' : 'text-[11px]',
          scoreTone(score),
        )}
      >
        {score}
        <span className="text-[0.75em]">٪</span>
      </span>
    </span>
  );
}

function Band({ label, value, warn }: { label: string; value: number | string | undefined; warn?: boolean }) {
  return (
    <div className={cn('rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/15', warn && 'bg-amber-400/25 ring-amber-200/40')}>
      <div className="text-2xl font-black tabular-nums leading-none">{value ?? '…'}</div>
      <div className="mt-1 text-[11px] text-white/75">{label}</div>
    </div>
  );
}

function TellerCard({ active, onClick, title, line, ar }: { active: boolean; onClick: () => void; title: string; line: TellerLine | null; ar: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'min-w-[9.5rem] shrink-0 rounded-xl bg-surface px-3 py-2 text-start ring-1 transition',
        active ? 'ring-2 ring-primary' : 'ring-border-subtle hover:bg-surface-sunken',
      )}
    >
      <div className="flex items-center gap-1.5">
        <span className="truncate text-sm font-bold">{title}</span>
        {line?.audit ? (
          <span className={cn('ms-auto rounded-md bg-surface-sunken px-1.5 text-[11px] font-black tabular-nums', scoreTone(line.audit.score))}>{line.audit.score}٪</span>
        ) : (
          line &&
          line.high > 0 && <span className="ms-auto rounded-md bg-danger-subtle px-1.5 text-[11px] font-bold text-danger-text">{line.high}</span>
        )}
      </div>
      {line ? (
        <div className="mt-0.5 space-y-0.5 text-[11px] text-content-tertiary">
          <div>
            {line.deals} {ar ? 'حركة' : 'deals'} · {line.findings} {ar ? 'ملاحظة' : 'findings'}
            {line.violations > 0 && (
              <span className="font-bold text-danger-text">
                {' '}
                · {line.violations} {ar ? 'مخالفة' : 'breaches'}
              </span>
            )}
          </div>
          {line.volume.length > 0 && (
            <div className="truncate" dir="ltr">
              {line.volume
                .slice(0, 3)
                .map((sum) => `${figure(sum.amount)} ${UNIT[sum.currency] ?? sum.currency}`)
                .join(' · ')}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-0.5 text-[11px] text-content-tertiary">{ar ? 'عرض الكل' : 'Show all'}</div>
      )}
    </button>
  );
}
