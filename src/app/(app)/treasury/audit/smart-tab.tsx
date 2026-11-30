'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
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
import { Textarea } from '@/ui/form';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';

type Area = 'DUPLICATE' | 'AMOUNT' | 'RATE' | 'RECEIPT';
type Severity = 'HIGH' | 'MEDIUM' | 'LOW';
type Verdict = 'OK' | 'FIXED' | 'VIOLATION';

interface Finding {
  key: string;
  code: string;
  area: Area;
  severity: Severity;
  tellerId: string | null;
  tellerName: string;
  refKind: 'deal' | 'request';
  reference: string;
  at: string;
  title: string;
  explain: string;
  facts: [string, string][];
  sum: string;
  href: string | null;
  verdict: { verdict: Verdict; note: string | null; by: string; at: string } | null;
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

const AREAS: { key: Area; icon: typeof Copy; ar: string; en: string; hint: string }[] = [
  { key: 'DUPLICATE', icon: Copy, ar: 'التكرار', en: 'Repeats', hint: 'حركات مكررة وإشعار لأكثر من تحويل' },
  { key: 'AMOUNT', icon: Banknote, ar: 'المبالغ', en: 'Amounts', hint: 'مبالغ لا تطابق سعرها أو أجزاءها' },
  { key: 'RATE', icon: Gauge, ar: 'أسعار الصرف', en: 'Rates', hint: 'أسعار أعطت الزبون أكثر من اللوحة' },
  { key: 'RECEIPT', icon: ReceiptText, ar: 'إشعارات الواتساب', en: 'Receipts', hint: 'إشعارات البنك مقابل التحويلات' },
];

const SEVERITY: Record<Severity, { ar: string; en: string; tone: 'danger' | 'warning' | 'neutral'; bar: string }> = {
  HIGH: { ar: 'خطيرة', en: 'Serious', tone: 'danger', bar: 'bg-danger' },
  MEDIUM: { ar: 'متوسطة', en: 'Medium', tone: 'warning', bar: 'bg-warning' },
  LOW: { ar: 'للعلم', en: 'Note', tone: 'neutral', bar: 'bg-border-strong' },
};

const VERDICT: Record<Verdict, { ar: string; en: string; tone: 'success' | 'primary' | 'danger'; icon: typeof CheckCircle2 }> = {
  OK: { ar: 'سليمة', en: 'Sound', tone: 'success', icon: CheckCircle2 },
  FIXED: { ar: 'خطأ صُحّح', en: 'Put right', tone: 'primary', icon: Wrench },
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
  const [writing, setWriting] = useState<{ key: string; verdict: Verdict } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [signing, setSigning] = useState<'idle' | 'confirm' | 'busy'>('idle');
  const [signed, setSigned] = useState<SignedDay[]>([]);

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
  const loadSigned = useCallback(() => {
    api
      .get<SignedDay[]>('/api/internal-audit/smart?days=1')
      .then(setSigned)
      .catch(() => setSigned([]));
  }, []);
  useEffect(loadSigned, [loadSigned]);

  const failure = (cause: unknown) =>
    toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));

  const decide = async (finding: Finding, verdict: Verdict, text: string | null) => {
    setBusy(finding.key);
    try {
      await api.post('/api/internal-audit/smart', { action: 'decide', day, key: finding.key, verdict, note: text });
      setWriting(null);
      setNote('');
      load(true);
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };
  const undo = async (finding: Finding) => {
    setBusy(finding.key);
    try {
      await api.post('/api/internal-audit/smart', { action: 'undo', day, key: finding.key });
      load(true);
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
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

  const findings = useMemo(
    () =>
      (data?.findings ?? []).filter(
        (finding) =>
          (!area || finding.area === area) &&
          (!teller || (finding.tellerId ?? `name:${finding.tellerName}`) === teller) &&
          (!onlyOpen || !finding.verdict),
      ),
    [data, area, teller, onlyOpen],
  );
  const isToday = day === hebronToday();
  const locked = Boolean(data?.report);
  const f = data?.figures;
  const progress = f && f.findings > 0 ? Math.round((f.decided / f.findings) * 100) : 100;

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
            <Skeleton key={index} className="h-36 rounded-2xl" />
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
                    {open > 0 && <span className="ms-auto rounded-md bg-warning-subtle px-1.5 text-[11px] font-bold text-warning-text">{open} {ar ? 'مفتوحة' : 'open'}</span>}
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
              {findings.length} {ar ? 'ملاحظة' : 'findings'}
            </span>
            {data.figures.reversed > 0 && (
              <span className="ms-auto text-xs text-content-tertiary">
                {ar ? `حُذفت ${data.figures.reversed} حركة اليوم — راجعها في «المراجعة اليومية»` : `${data.figures.reversed} deals reversed`}
              </span>
            )}
          </div>

          {/* --- The findings --- */}
          {findings.length === 0 ? (
            <EmptyState
              title={data.figures.findings === 0 ? (ar ? 'يوم سليم' : 'A clean day') : ar ? 'لا ملاحظات بهذا التصفية' : 'Nothing under this filter'}
              description={
                data.figures.findings === 0
                  ? ar
                    ? 'لم يجد المدقق تكراراً ولا خطأً في المبالغ ولا الأسعار ولا الإشعارات.'
                    : 'No repeats, sums, rates or receipts to question.'
                  : ''
              }
            />
          ) : (
            <div className="space-y-2">
              {findings.map((finding, index) => {
                const sev = SEVERITY[finding.severity];
                const word = finding.verdict;
                return (
                  <article
                    key={finding.key}
                    style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
                    className={cn(
                      'perf-rise relative overflow-hidden rounded-2xl bg-surface p-4 ps-5 ring-1',
                      word ? 'ring-border-subtle' : finding.severity === 'HIGH' ? 'ring-danger/40' : 'ring-border-subtle',
                    )}
                  >
                    <span className={cn('absolute inset-y-0 start-0 w-1.5', word ? (word.verdict === 'VIOLATION' ? 'bg-danger' : 'bg-success') : sev.bar)} />
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={sev.tone}>{ar ? sev.ar : sev.en}</Badge>
                      <h3 className="text-sm font-black">{finding.title}</h3>
                      <span className="text-xs text-content-tertiary">
                        {AREAS.find((entry) => entry.key === finding.area)?.[ar ? 'ar' : 'en']} · {clock(finding.at)}
                      </span>
                      <span className="ms-auto text-xs font-semibold text-content-secondary">{finding.tellerName}</span>
                    </div>

                    <p className="mt-2 text-sm leading-7 text-content">{finding.explain}</p>

                    <dl className="mt-2 grid gap-x-4 gap-y-1 rounded-xl bg-surface-sunken p-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
                      {finding.facts.map(([label, value]) => (
                        <div key={label} className="flex min-w-0 gap-1.5">
                          <dt className="shrink-0 text-content-tertiary">{label}:</dt>
                          <dd className="min-w-0 truncate font-semibold" title={value}>
                            {value}
                          </dd>
                        </div>
                      ))}
                    </dl>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {finding.href && (
                        <a
                          href={finding.href}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-primary-text ring-1 ring-border-subtle hover:bg-surface-sunken"
                        >
                          <ExternalLink className="size-3.5" />
                          {finding.refKind === 'deal' ? (ar ? 'فتح الحركة' : 'Open deal') : ar ? 'فتح في بنك' : 'Open in bank'}
                        </a>
                      )}

                      {word ? (
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 rounded-xl bg-surface-sunken px-3 py-1.5 text-xs">
                          <Badge tone={VERDICT[word.verdict].tone}>{ar ? VERDICT[word.verdict].ar : VERDICT[word.verdict].en}</Badge>
                          <span className="text-content-tertiary">
                            {word.by} · {clock(word.at)}
                          </span>
                          {word.note && <span className="font-semibold">{word.note}</span>}
                          {!locked && (
                            <button
                              type="button"
                              onClick={() => undo(finding)}
                              disabled={busy === finding.key}
                              className="ms-auto inline-flex items-center gap-1 text-content-tertiary hover:text-content"
                            >
                              <RotateCcw className="size-3.5" />
                              {ar ? 'تراجع' : 'Undo'}
                            </button>
                          )}
                        </div>
                      ) : locked ? null : writing?.key === finding.key ? (
                        <div className="w-full space-y-2">
                          <Textarea
                            rows={2}
                            value={note}
                            onChange={(event) => setNote(event.target.value)}
                            autoFocus
                            placeholder={
                              writing.verdict === 'VIOLATION'
                                ? ar
                                  ? 'ما الذي حدث؟ ما المبلغ وما الإجراء؟ (مطلوب)'
                                  : 'What happened? (required)'
                                : ar
                                  ? 'كيف صُحّح الخطأ؟ (اختياري)'
                                  : 'How was it put right? (optional)'
                            }
                          />
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant={writing.verdict === 'VIOLATION' ? 'danger' : 'primary'}
                              loading={busy === finding.key}
                              disabled={writing.verdict === 'VIOLATION' && !note.trim()}
                              onClick={() => decide(finding, writing.verdict, note.trim() || null)}
                            >
                              {ar ? `حفظ: ${VERDICT[writing.verdict].ar}` : `Save: ${VERDICT[writing.verdict].en}`}
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => { setWriting(null); setNote(''); }}>
                              {t('common.cancel')}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="ms-auto flex flex-wrap gap-2">
                          <Button size="sm" variant="secondary" loading={busy === finding.key} onClick={() => decide(finding, 'OK', null)}>
                            <CheckCircle2 className="size-4 text-success-text" />
                            {ar ? 'سليمة' : 'Sound'}
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => { setWriting({ key: finding.key, verdict: 'FIXED' }); setNote(''); }}>
                            <Wrench className="size-4 text-primary-text" />
                            {ar ? 'خطأ صُحّح' : 'Put right'}
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => { setWriting({ key: finding.key, verdict: 'VIOLATION' }); setNote(''); }}>
                            <OctagonAlert className="size-4 text-danger-text" />
                            {ar ? 'مخالفة' : 'Breach'}
                          </Button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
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
                      {ar ? 'وقّعه' : 'Signed by'} {data.report.signedBy} · {new Date(data.report.signedAt).toLocaleString(ar ? 'ar-EG' : 'en-GB', { timeZone: 'Asia/Hebron' })}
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
                {row.violations > 0 && <Badge tone="danger">{row.violations} {ar ? 'مخالفة' : 'breaches'}</Badge>}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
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
        {line && line.high > 0 && <span className="ms-auto rounded-md bg-danger-subtle px-1.5 text-[11px] font-bold text-danger-text">{line.high}</span>}
      </div>
      {line ? (
        <div className="mt-0.5 space-y-0.5 text-[11px] text-content-tertiary">
          <div>
            {line.deals} {ar ? 'حركة' : 'deals'} · {line.findings} {ar ? 'ملاحظة' : 'findings'}
            {line.violations > 0 && <span className="font-bold text-danger-text"> · {line.violations} {ar ? 'مخالفة' : 'breaches'}</span>}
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
