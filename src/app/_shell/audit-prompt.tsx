'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AlertTriangle, CheckCircle2, ClipboardCheck, MessageSquareWarning, ShieldAlert } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { tryParseMoney } from '@/core/money/money';
import { Money } from '@/ui/display';
import { Button } from '@/ui/primitives';
import { MoneyInput, Textarea } from '@/ui/form';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';

interface Currency {
  code: string;
  nameAr: string;
  nameEn: string;
  decimals: number;
}

interface Mine {
  open: { id: string; kind: 'SURPRISE' | 'ROUTINE'; requestedAt: string; requestedBy: string | null } | null;
  currencies?: Currency[];
  waitingNotes: number;
}

interface ResultLine {
  currency: string;
  counted: string;
  expected: string;
  difference: string;
}

const POLL_MS = 20_000;

/**
 * What the supervisor asks of a teller, on whatever page they are: a surprise
 * count stays over the screen until it is counted — the expected figures never
 * shown — and notes waiting for an answer sit in a bar at the top.
 */
export function AuditPrompt({ enabled }: { enabled: boolean }) {
  const { t, locale } = useLocale();
  const toast = useToast();
  const pathname = usePathname();
  const [mine, setMine] = useState<Mine | null>(null);
  const [entries, setEntries] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ lines: ResultLine[]; hasDifference: boolean } | null>(null);

  const load = useCallback(() => {
    api
      .get<Mine>('/api/internal-audit/mine')
      .then(setMine)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    load();
    const timer = setInterval(load, POLL_MS);
    // A teller starting their own count from a page asks this to look again at once.
    const again = () => load();
    window.addEventListener('ifms:audit-refresh', again);
    return () => {
      clearInterval(timer);
      window.removeEventListener('ifms:audit-refresh', again);
    };
  }, [enabled, load]);

  if (!enabled) return null;

  const open = mine?.open ?? null;
  const currencies = mine?.currencies ?? [];

  const submit = async () => {
    if (!open) return;
    const lines: { currency: string; amount: string }[] = [];
    for (const currency of currencies) {
      const raw = (entries[currency.code] ?? '').trim();
      if (!raw) continue;
      const scaled = tryParseMoney(raw);
      if (scaled === null || scaled < 0n) {
        toast.error(t('errors.title'), currency.code);
        return;
      }
      lines.push({ currency: currency.code, amount: scaled.toString() });
    }
    setBusy(true);
    try {
      const done = await api.post<{ lines: ResultLine[]; hasDifference: boolean }>(
        `/api/internal-audit/counts/${open.id}/submit`,
        { lines, note: note.trim() || null },
      );
      setResult(done);
      setEntries({});
      setNote('');
      setConfirming(false);
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* --- Notes waiting for an answer: a bar over every page but their own --- */}
      {mine && mine.waitingNotes > 0 && !open && !result && pathname !== '/counter/my-reviews' && (
        <Link
          href="/counter/my-reviews"
          className="fixed inset-x-0 top-0 z-[60] flex items-center justify-center gap-2 bg-warning px-3 py-2 text-sm font-bold text-white shadow-md"
        >
          <MessageSquareWarning className="size-4" />
          {t('internalAudit.waitingBanner').replace('{count}', String(mine.waitingNotes))}
          <span className="rounded-md bg-white/20 px-2 py-0.5 text-xs">{t('internalAudit.open')}</span>
        </Link>
      )}

      {/* --- The count: over the whole screen until it is in --- */}
      {(open || result) && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="perf-rise max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-surface shadow-2xl">
            {result ? (
              <div className="space-y-4 p-5">
                <div className="flex flex-col items-center gap-2 text-center">
                  {result.hasDifference ? (
                    <AlertTriangle className="size-12 text-warning-text" />
                  ) : (
                    <CheckCircle2 className="size-12 text-success-text" />
                  )}
                  <p className="text-lg font-black">
                    {result.hasDifference ? t('internalAudit.resultDiff') : t('internalAudit.resultMatched')}
                  </p>
                </div>
                <ResultTable lines={result.lines} />
                <Button className="w-full" onClick={() => { setResult(null); load(); }}>
                  {t('internalAudit.doneClose')}
                </Button>
              </div>
            ) : open ? (
              <>
                <div className={cn('flex items-start gap-3 rounded-t-2xl p-5 text-white', open.kind === 'SURPRISE' ? 'bg-gradient-to-l from-[#7f1d1d] to-[#dc2626]' : 'bg-gradient-to-l from-[#0b2a6f] to-[#2563eb]')}>
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/15">
                    {open.kind === 'SURPRISE' ? <ShieldAlert className="size-6" /> : <ClipboardCheck className="size-6" />}
                  </span>
                  <div>
                    <h2 className="text-lg font-black">
                      {open.kind === 'SURPRISE' ? t('internalAudit.surpriseTitle') : t('internalAudit.routineTitle')}
                    </h2>
                    <p className="mt-0.5 text-sm text-white/85">
                      {open.kind === 'SURPRISE'
                        ? t('internalAudit.surpriseBody').replace('{who}', open.requestedBy ?? '—')
                        : t('internalAudit.routineBody')}
                    </p>
                  </div>
                </div>
                <div className="space-y-3 p-5">
                  <p className="rounded-xl bg-surface-sunken px-3 py-2 text-xs text-content-secondary">{t('internalAudit.blindHint')}</p>
                  <div className="grid gap-2">
                    {currencies.map((currency) => (
                      <label key={currency.code} className="flex items-center gap-3">
                        <span className="w-28 shrink-0 text-sm font-semibold">
                          {locale === 'ar' ? currency.nameAr : currency.nameEn}
                        </span>
                        <MoneyInput
                          value={entries[currency.code] ?? ''}
                          onValueChange={(value) => setEntries((current) => ({ ...current, [currency.code]: value }))}
                          currency={currency.code}
                          decimals={currency.decimals}
                          placeholder="0"
                        />
                      </label>
                    ))}
                  </div>
                  <Textarea
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder={t('internalAudit.yourNote')}
                    rows={2}
                  />
                  {confirming ? (
                    <div className="space-y-2 rounded-xl bg-warning-subtle p-3">
                      <p className="text-sm font-semibold text-warning-text">{t('internalAudit.confirmSubmit')}</p>
                      <div className="flex gap-2">
                        <Button className="flex-1" onClick={submit} loading={busy}>
                          {t('internalAudit.submit')}
                        </Button>
                        <Button variant="secondary" onClick={() => setConfirming(false)} disabled={busy}>
                          {t('common.cancel')}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button className="w-full" onClick={() => setConfirming(true)}>
                      {t('internalAudit.submit')}
                    </Button>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}

/** Counted against expected, a currency a row: shown only once the count is in. */
export function ResultTable({ lines }: { lines: ResultLine[] }) {
  const { t } = useLocale();
  if (lines.length === 0) return null;
  return (
    <div className="overflow-hidden rounded-xl ring-1 ring-border-subtle">
      <table className="w-full text-sm">
        <thead className="bg-surface-sunken text-xs text-content-tertiary">
          <tr>
            <th className="px-3 py-2 text-start font-semibold" />
            <th className="px-3 py-2 text-end font-semibold">{t('internalAudit.counted')}</th>
            <th className="px-3 py-2 text-end font-semibold">{t('internalAudit.expected')}</th>
            <th className="px-3 py-2 text-end font-semibold">{t('internalAudit.difference')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const difference = BigInt(line.difference);
            return (
              <tr key={line.currency} className="border-t border-border-subtle">
                <td className="px-3 py-2 font-bold">{line.currency}</td>
                <td className="px-3 py-2 text-end tabular-nums"><Money value={line.counted} /></td>
                <td className="px-3 py-2 text-end tabular-nums"><Money value={line.expected} /></td>
                <td className={cn('px-3 py-2 text-end font-bold tabular-nums', difference > 0n ? 'text-danger-text' : difference < 0n ? 'text-warning-text' : 'text-success-text')}>
                  {difference === 0n ? (
                    t('internalAudit.matched')
                  ) : (
                    <>
                      {difference > 0n ? t('internalAudit.short') : t('internalAudit.over')}{' '}
                      <Money value={(difference < 0n ? -difference : difference).toString()} />
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
