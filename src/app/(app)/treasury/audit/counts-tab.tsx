'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { formatDateTime } from '@/i18n/format';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Badge, Button, EmptyState, Skeleton } from '@/ui/primitives';
import { Input, Select } from '@/ui/form';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import { ResultTable } from '@/app/_shell/audit-prompt';

interface CountRow {
  id: string;
  kind: 'SURPRISE' | 'ROUTINE';
  status: 'REQUESTED' | 'SUBMITTED' | 'ACCEPTED' | 'CANCELLED';
  teller: { id: string; name: string };
  requestedBy: string | null;
  requestedAt: string;
  submittedAt: string | null;
  minutesToSubmit: number | null;
  lines: { currency: string; counted: string; expected: string; difference: string }[];
  hasDifference: boolean;
  tellerNote: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
}

interface Teller {
  id: string;
  name: string;
  waiting: boolean;
}

const STATUS_TONE = { REQUESTED: 'warning', SUBMITTED: 'primary', ACCEPTED: 'success', CANCELLED: 'neutral' } as const;

export function CountsTab() {
  const { t, locale } = useLocale();
  const toast = useToast();
  const [rows, setRows] = useState<CountRow[] | null>(null);
  const [tellers, setTellers] = useState<Teller[]>([]);
  const [who, setWho] = useState('');
  const [asking, setAsking] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api.get<CountRow[]>('/api/internal-audit/counts').then(setRows).catch(() => setRows([]));
    api.get<Teller[]>('/api/internal-audit/counts/tellers').then(setTellers).catch(() => setTellers([]));
  }, []);
  useEffect(() => {
    load();
    // A count asked comes in while the page is open.
    const timer = setInterval(load, 20_000);
    return () => clearInterval(timer);
  }, [load]);

  const failure = (cause: unknown) =>
    toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));

  const ask = async () => {
    if (!who) return;
    setAsking(true);
    try {
      await api.post('/api/internal-audit/counts', { tellerId: who });
      toast.success(t('internalAudit.asked'));
      setWho('');
      load();
    } catch (cause) {
      failure(cause);
    } finally {
      setAsking(false);
    }
  };

  const decide = async (row: CountRow, action: 'ACCEPT' | 'CANCEL') => {
    setBusy(row.id);
    try {
      await api.post(`/api/internal-audit/counts/${row.id}/decide`, { action, note: notes[row.id] ?? null });
      load();
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* --- Ask a count --- */}
      <section className="perf-rise flex flex-wrap items-end gap-3 rounded-2xl bg-gradient-to-l from-[#7f1d1d] via-[#b91c1c] to-[#dc2626] p-4 text-white shadow-[var(--shadow-md)]">
        <ShieldAlert className="size-7 shrink-0" />
        <div className="min-w-0 flex-1">
          <h3 className="font-black">{t('internalAudit.askCount')}</h3>
          <p className="text-xs text-white/80">{t('internalAudit.noCountsHint')}</p>
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          <Select
            value={who}
            onChange={(event) => setWho(event.target.value)}
            className="min-w-48 !bg-white !text-gray-900"
            placeholder={t('internalAudit.askWho')}
            options={tellers.map((person) => ({
              value: person.id,
              label: person.waiting ? `${person.name} — ${t('internalAudit.waitingCount')}` : person.name,
              disabled: person.waiting,
            }))}
          />
          <Button onClick={ask} loading={asking} disabled={!who} variant="secondary">
            {t('internalAudit.askCount')}
          </Button>
        </div>
      </section>

      {!rows ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : rows.length === 0 ? (
        <EmptyState title={t('internalAudit.noCounts')} description={t('internalAudit.noCountsHint')} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {rows.map((row, index) => (
            <article
              key={row.id}
              style={{ animationDelay: `${Math.min(index, 10) * 50}ms` }}
              className={cn(
                'perf-rise space-y-3 rounded-2xl bg-surface p-4 ring-1',
                row.status === 'SUBMITTED' && row.hasDifference ? 'ring-danger/50' : 'ring-border-subtle',
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                {row.status === 'REQUESTED' ? (
                  <Clock className="size-5 text-warning-text" />
                ) : row.hasDifference ? (
                  <AlertTriangle className="size-5 text-danger-text" />
                ) : (
                  <CheckCircle2 className="size-5 text-success-text" />
                )}
                <span className="font-bold">{row.teller.name}</span>
                <Badge tone={row.kind === 'SURPRISE' ? 'danger' : 'primary'}>{t(`internalAudit.kind.${row.kind}` as never)}</Badge>
                <Badge tone={STATUS_TONE[row.status]}>{t(`internalAudit.countStatus.${row.status}` as never)}</Badge>
              </div>
              <div className="text-xs text-content-tertiary">
                {formatDateTime(row.requestedAt, locale)}
                {row.requestedBy ? ` · ${t('internalAudit.by').replace('{who}', row.requestedBy)}` : ''}
                {row.minutesToSubmit !== null ? ` · ${t('internalAudit.tookMinutes').replace('{minutes}', String(row.minutesToSubmit))}` : ''}
              </div>
              {row.lines.length > 0 && <ResultTable lines={row.lines} />}
              {row.tellerNote && <p className="text-sm text-content-secondary">{t('internalAudit.tellerNote').replace('{note}', row.tellerNote)}</p>}
              {row.decisionNote && <p className="text-sm font-semibold">{row.decisionNote}</p>}
              {row.status === 'SUBMITTED' && (
                <div className="flex gap-2">
                  <Input
                    value={notes[row.id] ?? ''}
                    onChange={(event) => setNotes((current) => ({ ...current, [row.id]: event.target.value }))}
                    placeholder={t('internalAudit.acceptNote')}
                  />
                  <Button onClick={() => decide(row, 'ACCEPT')} loading={busy === row.id}>
                    {t('internalAudit.accept')}
                  </Button>
                </div>
              )}
              {row.status === 'REQUESTED' && (
                <Button size="sm" variant="secondary" onClick={() => decide(row, 'CANCEL')} loading={busy === row.id}>
                  {t('internalAudit.cancelCount')}
                </Button>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
