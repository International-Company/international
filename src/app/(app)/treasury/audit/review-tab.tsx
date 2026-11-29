'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, MessageSquareWarning, ShieldAlert, Shuffle, Split, TrendingUp, Trash2 } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { formatDateTime } from '@/i18n/format';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Money } from '@/ui/display';
import { Badge, Button, EmptyState, Skeleton } from '@/ui/primitives';
import { Textarea } from '@/ui/form';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import { STATUS_TONE } from '../../counter/my-reviews/my-reviews-view';

type Reason = 'REVERSED_AFTER_CASH' | 'SPLIT' | 'OFF_RATE' | 'SAMPLE';

interface Item {
  id: string;
  reference: string;
  type: string;
  createdAt: string;
  teller: { id: string; name: string };
  customer: string | null;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  status: string;
  reasons: Reason[];
  details: { deviationBps?: number; splitCount?: number; reversedBy?: string; reversedAfterMinutes?: number; reverseReason?: string | null };
  review: { id: string; status: 'OK' | 'FLAGGED' | 'ANSWERED' | 'CLOSED'; note: string | null; reviewedBy: string; reviewedAt: string; reply: string | null } | null;
}

interface Day {
  day: string;
  rules: { deviationPct: number; splitAt: number; samplePct: number };
  deals: number;
  items: Item[];
  tellers: { id: string; name: string; deals: number; raised: number; pending: number }[];
}

const REASON_ICON: Record<Reason, typeof Trash2> = { REVERSED_AFTER_CASH: Trash2, SPLIT: Split, OFF_RATE: TrendingUp, SAMPLE: Shuffle };
const REASON_TONE: Record<Reason, 'danger' | 'warning' | 'primary' | 'neutral'> = {
  REVERSED_AFTER_CASH: 'danger',
  OFF_RATE: 'warning',
  SPLIT: 'primary',
  SAMPLE: 'neutral',
};

const hebronToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' }).format(new Date());
const shift = (day: string, by: number) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + by);
  return date.toISOString().slice(0, 10);
};

export function ReviewTab() {
  const { t, locale } = useLocale();
  const toast = useToast();
  const [day, setDay] = useState(hebronToday);
  const [teller, setTeller] = useState<string | null>(null);
  const [data, setData] = useState<Day | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setData(null);
    api
      .get<Day>(`/api/internal-audit/review?day=${day}`)
      .then(setData)
      .catch(() => setData({ day, rules: { deviationPct: 0, splitAt: 0, samplePct: 0 }, deals: 0, items: [], tellers: [] }));
  }, [day]);
  useEffect(load, [load]);

  const failure = (cause: unknown) =>
    toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));

  const decide = async (item: Item, verdict: 'OK' | 'FLAGGED') => {
    setBusy(item.id);
    try {
      await api.post('/api/internal-audit/review', { transactionId: item.id, verdict, note: verdict === 'FLAGGED' ? note : null, reasons: item.reasons });
      setWriting(null);
      setNote('');
      load();
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };

  const items = (data?.items ?? []).filter((item) => !teller || item.teller.id === teller);
  const pending = items.filter((item) => !item.review).length;
  const isToday = day === hebronToday();

  return (
    <div className="space-y-4">
      {/* --- The day, and its figures --- */}
      <section className="perf-rise relative overflow-hidden rounded-2xl bg-gradient-to-l from-[#0b2a6f] via-[#1e40af] to-[#2563eb] p-4 text-white shadow-[var(--shadow-md)]">
        <div className="flex flex-wrap items-center gap-3">
          <ShieldAlert className="size-6" />
          <div className="flex items-center gap-1 rounded-xl bg-white/10 p-1 ring-1 ring-white/15">
            <button type="button" className="grid size-8 place-items-center rounded-lg hover:bg-white/15" onClick={() => setDay(shift(day, -1))} aria-label="−1">
              <ChevronRight className="size-4" />
            </button>
            <input
              type="date"
              value={day}
              max={hebronToday()}
              onChange={(event) => event.target.value && setDay(event.target.value)}
              className="h-8 rounded-lg bg-transparent px-2 text-sm font-bold text-white [color-scheme:dark]"
            />
            <button type="button" disabled={isToday} className="grid size-8 place-items-center rounded-lg hover:bg-white/15 disabled:opacity-40" onClick={() => setDay(shift(day, 1))} aria-label="+1">
              <ChevronLeft className="size-4" />
            </button>
          </div>
          {data && (
            <span className="ms-auto text-xs text-white/75">
              {t('internalAudit.rules')
                .replace('{pct}', String(data.rules.deviationPct))
                .replace('{split}', String(data.rules.splitAt))
                .replace('{sample}', String(data.rules.samplePct))}
            </span>
          )}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <BandFigure label={t('internalAudit.deals')} value={data?.deals ?? null} />
          <BandFigure label={t('internalAudit.raised')} value={data ? items.length : null} />
          <BandFigure label={t('internalAudit.pending')} value={data ? pending : null} warn={pending > 0} />
        </div>
      </section>

      {/* --- Tellers of the day --- */}
      {data && data.tellers.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Chip active={!teller} onClick={() => setTeller(null)} label={t('internalAudit.allTellers')} />
          {data.tellers.map((person) => (
            <Chip
              key={person.id}
              active={teller === person.id}
              onClick={() => setTeller(person.id)}
              label={person.name}
              count={person.raised}
              warn={person.pending > 0}
            />
          ))}
        </div>
      )}

      {/* --- The deals raised --- */}
      {!data ? (
        <div className="space-y-2">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-28 rounded-2xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState title={t('internalAudit.nothing')} description={t('internalAudit.nothingHint')} />
      ) : (
        <div className="space-y-2">
          {items.map((item, index) => {
            const serious = item.reasons.includes('REVERSED_AFTER_CASH');
            return (
              <article
                key={item.id}
                style={{ animationDelay: `${Math.min(index, 12) * 50}ms` }}
                className={cn(
                  'perf-rise space-y-2 rounded-2xl bg-surface p-4 ring-1',
                  item.review ? 'ring-border-subtle opacity-90' : serious ? 'ring-danger/50' : 'ring-border-subtle',
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {item.reasons.map((reason) => {
                    const Icon = REASON_ICON[reason];
                    return (
                      <Badge key={reason} tone={REASON_TONE[reason]}>
                        <Icon className="me-1 inline size-3.5" />
                        {t(`internalAudit.reason.${reason}` as never)}
                      </Badge>
                    );
                  })}
                  <span className="ms-auto text-xs font-semibold text-content-secondary">{item.teller.name}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="font-mono text-xs font-bold" dir="ltr">{item.reference}</span>
                  <span className="text-xs text-content-tertiary">{formatDateTime(item.createdAt, locale)}</span>
                  <span className="font-semibold">
                    <Money value={item.fromAmount} currency={item.fromCurrency} /> ← <Money value={item.toAmount} currency={item.toCurrency} />
                  </span>
                  {item.customer && <span className="text-content-secondary">{item.customer}</span>}
                </div>
                <ul className="space-y-0.5 text-xs text-content-secondary">
                  {item.details.reversedBy && (
                    <li className="font-semibold text-danger-text">
                      {t('internalAudit.reversedBy').replace('{who}', item.details.reversedBy).replace('{minutes}', String(item.details.reversedAfterMinutes ?? 0))}
                      {item.details.reverseReason ? ` — ${t('internalAudit.reverseReason').replace('{reason}', item.details.reverseReason)}` : ''}
                    </li>
                  )}
                  {item.details.deviationBps !== undefined && (
                    <li>{t('internalAudit.deviation').replace('{pct}', (item.details.deviationBps / 100).toFixed(2))}</li>
                  )}
                  {item.details.splitCount !== undefined && <li>{t('internalAudit.splitCount').replace('{count}', String(item.details.splitCount))}</li>}
                </ul>

                {item.review ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-sunken px-3 py-2 text-xs">
                    <Badge tone={STATUS_TONE[item.review.status]}>{t(`internalAudit.status.${item.review.status}` as never)}</Badge>
                    <span className="text-content-tertiary">{t('internalAudit.by').replace('{who}', item.review.reviewedBy)}</span>
                    {item.review.note && <span className="font-semibold">{item.review.note}</span>}
                    {item.review.reply && (
                      <span className="w-full text-content-secondary">
                        {t('internalAudit.reply')}: {item.review.reply}
                      </span>
                    )}
                  </div>
                ) : writing === item.id ? (
                  <div className="space-y-2">
                    <Textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder={t('internalAudit.notePlaceholder')} autoFocus />
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => decide(item, 'FLAGGED')} loading={busy === item.id} disabled={!note.trim()}>
                        {t('internalAudit.sendNote')}
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => { setWriting(null); setNote(''); }}>
                        {t('common.cancel')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => decide(item, 'OK')} loading={busy === item.id}>
                      <CheckCircle2 className="size-4 text-success-text" />
                      {t('internalAudit.ok')}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => { setWriting(item.id); setNote(''); }}>
                      <MessageSquareWarning className="size-4 text-warning-text" />
                      {t('internalAudit.flag')}
                    </Button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function BandFigure({ label, value, warn }: { label: string; value: number | null; warn?: boolean }) {
  return (
    <div className={cn('rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/15', warn && 'bg-amber-400/25 ring-amber-200/40')}>
      <div className="text-2xl font-black tabular-nums leading-none">{value ?? '…'}</div>
      <div className="mt-1 text-[11px] text-white/75">{label}</div>
    </div>
  );
}

function Chip({ active, onClick, label, count, warn }: { active: boolean; onClick: () => void; label: string; count?: number; warn?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold ring-1',
        active ? 'bg-primary-subtle text-primary-text ring-primary/30' : 'text-content-secondary ring-border-subtle hover:bg-surface-sunken',
      )}
    >
      {label}
      {count !== undefined && (
        <span className={cn('rounded-md px-1.5 text-xs tabular-nums', warn ? 'bg-warning-subtle text-warning-text' : 'bg-surface-sunken')}>{count}</span>
      )}
    </button>
  );
}
