'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Plus } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { canonicalPair, HOME_CURRENCY } from '@/lib/home-currency';
import { marketRate, writeRate } from '@/lib/rate-draft';
import { DateText, Rate } from '@/ui/display';
import { Field, Select, Switch } from '@/ui/form';
import { Dialog, useToast } from '@/ui/overlay';
import { Alert, Badge, Button, Card, CardBody, CardHeader, EmptyState } from '@/ui/primitives';
import { cn } from '@/ui/utils';
import { PairHistory } from './pair-history';
import { lineOf, RateCard, type Draft, type PairCard } from './rate-card';
import { ReviewDialog } from './review-dialog';
import { CHANNELS, type BoardRow, type Coverage, type CurrencyOption, type HistoryRow } from './types';

/**
 * The rate board.
 *
 * Built around a single question: can the counter trade right now? Every pair
 * the tools need has a card whether or not a rate exists, the ones without a
 * rate first, because the pair with no rate is the one stopping the machine.
 *
 * A price is changed where it stands. Nothing typed reaches the counter until
 * it is reviewed — the old beside the new, and what it means to a customer —
 * and everything changed is published together, or none of it.
 */
export function RatesView({
  board,
  history,
  currencies,
  coverage,
  canManage,
}: {
  board: BoardRow[];
  history: HistoryRow[];
  currencies: CurrencyOption[];
  coverage: Coverage[];
  canManage: boolean;
}) {
  const { t, ln } = useLocale();
  const router = useRouter();
  const toast = useToast();

  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [linked, setLinked] = useState(true);
  /** Pairs asked for here that no tool needs and no price was ever put on. */
  const [added, setAdded] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyOf, setHistoryOf] = useState<{ base: string; quote: string } | null>(null);
  const [choosing, setChoosing] = useState<{ base: string; quote: string } | null>(null);
  const [filter, setFilter] = useState('');
  const [market, setMarket] = useState<{ pair: string; rate: string }[]>([]);

  // To compare with, and no more: nothing here puts a market figure in a price.
  useEffect(() => {
    api
      .get<{ pairs: { pair: string; rate: string }[] }>('/api/market')
      .then((found) => setMarket(found.pairs))
      .catch(() => undefined);
  }, []);

  // Live rows with the shekel as their base: published the wrong way round,
  // never used to price, and only confusing while they stay on the board.
  const backwards = board.filter((row) => row.baseCode === HOME_CURRENCY);

  const cards = useMemo<PairCard[]>(() => {
    const byId = new Map(board.map((row) => [row.id, row]));
    const byLine = new Map(board.map((row) => [`${row.baseCode}/${row.quoteCode}:${row.channel}`, row]));
    const pairs = new Map<string, { required: boolean; missing: boolean }>();
    for (const entry of coverage) {
      // A pair the engine prices by inverting is shown the way it is kept.
      const kept = coverage
        .filter((other) => other.pair === entry.pair && other.rateId)
        .map((other) => byId.get(other.rateId!))
        .find(Boolean);
      const pair = kept ? `${kept.baseCode}/${kept.quoteCode}` : canonicalPair(entry.from, entry.to).join('/');
      const had = pairs.get(pair);
      pairs.set(pair, { required: true, missing: Boolean(had?.missing) || entry.rateId === null });
    }
    for (const row of board) {
      const pair = `${row.baseCode}/${row.quoteCode}`;
      if (row.baseCode !== HOME_CURRENCY && !pairs.has(pair)) pairs.set(pair, { required: false, missing: false });
    }
    for (const pair of added) if (!pairs.has(pair)) pairs.set(pair, { required: false, missing: false });

    return [...pairs]
      .sort(([, a], [, b]) => Number(b.missing) - Number(a.missing))
      .map(([pair, { required }]) => {
        const [base, quote] = pair.split('/') as [string, string];
        return {
          base,
          quote,
          lines: CHANNELS.map((channel) => {
            const key = `${pair}:${channel}`;
            return lineOf(base, quote, channel, byLine.get(key) ?? null, required, drafts[key]);
          }),
        };
      });
  }, [board, coverage, added, drafts]);

  const changed = cards.flatMap((card) => card.lines).filter((line) => line.state !== 'same');
  const ready = changed.filter((line) => line.state === 'ready');
  const unfinished = changed.length > ready.length;
  const missing = cards.some((card) => card.lines.some((line) => line.required && !line.row));

  const onDraft = useCallback((key: string, draft: Draft | null) => {
    setDrafts((current) => {
      const next = { ...current };
      if (draft) next[key] = draft;
      else delete next[key];
      return next;
    });
  }, []);

  // Typed and not published: leaving the page asks first.
  const waiting = changed.length > 0;
  useEffect(() => {
    if (!waiting) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [waiting]);

  const failure = (caught: unknown) =>
    caught instanceof ApiError ? say(t, caught.messageKey, caught.params) || caught.message : t('errors.generic');

  const publish = async ({ note, sure }: { note: string; sure: boolean }) => {
    setError(null);
    setBusy(true);
    try {
      await api.put('/api/exchange/rates', {
        rates: ready.map((line) => ({
          baseCode: line.base,
          quoteCode: line.quote,
          channel: line.channel,
          buyRate: writeRate(line.buy!),
          sellRate: writeRate(line.sell!),
          seen: line.row?.id ?? null,
        })),
        note: note || undefined,
        sure,
      });
      toast.success(t('rates.publishedMany', { count: ready.length }));
      setDrafts({});
      setReviewing(false);
    } catch (caught) {
      setError(failure(caught));
    } finally {
      setBusy(false);
      // Refused because it moved meanwhile, the price as it is now is shown beside what was typed.
      router.refresh();
    }
  };

  const [retiring, setRetiring] = useState<string | null>(null);
  const retire = async (row: BoardRow) => {
    setRetiring(row.id);
    try {
      await api.delete(`/api/exchange/rates?id=${encodeURIComponent(row.id)}`);
      toast.success(t('rates.retired'), `${row.baseCode}/${row.quoteCode}`);
      router.refresh();
    } catch (caught) {
      toast.error(failure(caught));
    } finally {
      setRetiring(null);
    }
  };

  /** Its card on the screen, made if there is none, with its first price ready to be typed. */
  const show = (from: string, to: string) => {
    const [base, quote] = canonicalPair(from, to);
    // Kept the other way round, it is that card.
    const kept = cards.find((card) => card.base === quote && card.quote === base);
    const pair = kept ? `${quote}/${base}` : `${base}/${quote}`;
    setAdded((current) => (current.includes(pair) ? current : [...current, pair]));
    setTimeout(() => {
      const card = document.getElementById(`pair-${pair.replace('/', '-')}`);
      card?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      card?.querySelector('input')?.focus({ preventScroll: true });
    }, 60);
  };

  const restore = (row: HistoryRow) => {
    setHistoryOf(null);
    onDraft(`${row.baseCode}/${row.quoteCode}:${row.channel}`, {
      buy: writeRate(row.buyRate),
      sell: writeRate(row.sellRate),
    });
    show(row.baseCode, row.quoteCode);
    toast.success(t('rates.restored'));
  };

  const shownHistory = filter ? history.filter((row) => `${row.baseCode}/${row.quoteCode}` === filter) : history;
  const options = currencies.map((c) => ({ value: c.code, label: `${c.code} — ${ln(c, 'name')}` }));

  return (
    <div className="space-y-4">
      {/* --- Prices published the wrong way round ------------------------ */}
      {backwards.length > 0 && (
        <Alert tone="danger" icon={<AlertTriangle />} title={t('rates.backwardsTitle')}>
          <p>{t('rates.backwardsBody')}</p>
          <ul className="mt-2 space-y-2">
            {backwards.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs ltr-content">
                  {row.baseCode}/{row.quoteCode} · {row.channel === 'BROKER' ? t('drawers.broker') : t('drawers.cash')} ·{' '}
                  <Rate value={row.buyRate} /> / <Rate value={row.sellRate} />
                </span>
                {canManage && (
                  <>
                    <Button size="sm" variant="danger" loading={retiring === row.id} onClick={() => void retire(row)}>
                      {t('rates.retire')}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => show(row.quoteCode, row.baseCode)}>
                      {t('rates.publishAs', { pair: `${row.quoteCode}/${row.baseCode}` })}
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Alert>
      )}

      {missing && (
        <Alert tone="danger" icon={<AlertTriangle />} title={t('rates.missingTitle')}>
          {t('rates.missingShort')}
        </Alert>
      )}

      {canManage && cards.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Switch checked={linked} onCheckedChange={setLinked} label={t('rates.linked')} description={t('rates.linkedHint')} />
          <Button
            variant="secondary"
            size="sm"
            icon={<Plus />}
            onClick={() => setChoosing({ base: currencies[0]?.code ?? 'USD', quote: HOME_CURRENCY })}
          >
            {t('rates.otherPair')}
          </Button>
        </div>
      )}

      {cards.length === 0 ? (
        <Card>
          <EmptyState title={t('rates.noPairs')} description={t('rates.noPairsHint')} />
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {cards.map((card) => (
            <div key={`${card.base}/${card.quote}`} id={`pair-${card.base}-${card.quote}`} className="min-w-0 scroll-mt-24">
              <RateCard
                card={card}
                currencies={currencies}
                market={marketRate(market, card.base, card.quote)}
                linked={linked}
                canManage={canManage}
                onDraft={onDraft}
                onHistory={() => setHistoryOf({ base: card.base, quote: card.quote })}
              />
            </div>
          ))}
        </div>
      )}

      {/* --- What was changed and is not published yet -------------------- */}
      {waiting && (
        <div className="sticky bottom-3 z-20 pb-[env(safe-area-inset-bottom)]">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface p-3 shadow-xl ring-1 ring-primary/40">
            <div className="min-w-0 text-sm">
              <p className="font-semibold text-content">{t('rates.pending', { count: changed.length })}</p>
              {unfinished && <p className="text-xs text-danger-text">{t('rates.fixFirst')}</p>}
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setDrafts({})}>
                {t('rates.undoAll')}
              </Button>
              <Button
                variant="primary"
                disabled={unfinished}
                onClick={() => {
                  setError(null);
                  setReviewing(true);
                }}
              >
                {t('rates.review')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* --- Everything published, newest first -------------------------- */}
      <Card>
        <CardHeader
          title={t('rates.history')}
          description={t('rates.historyHint')}
          actions={
            <Select
              aria-label={t('rates.pair')}
              options={[
                { value: '', label: t('rates.allPairs') },
                ...[...new Set(history.map((row) => `${row.baseCode}/${row.quoteCode}`))].map((pair) => ({
                  value: pair,
                  label: pair,
                })),
              ]}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              className="sm:w-40"
            />
          }
        />

        {shownHistory.length === 0 ? (
          <CardBody>
            <p className="py-6 text-center text-sm text-content-secondary">{t('common.noResults')}</p>
          </CardBody>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border-base bg-surface-sunken">
                  <Th>{t('rates.pair')}</Th>
                  <Th align="end">{t('rates.buyRate')}</Th>
                  <Th align="end">{t('rates.sellRate')}</Th>
                  <Th align="end" hideOnMobile>
                    {t('rates.effectiveFrom')}
                  </Th>
                  <Th align="end" hideOnMobile>
                    {t('rates.effectiveTo')}
                  </Th>
                  <Th hideOnMobile>{t('rates.changedBy')}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-base">
                {shownHistory.map((row) => (
                  <tr key={row.id} className="hover:bg-surface-hover">
                    <td className="px-4 py-2.5">
                      <span className="flex flex-wrap items-center gap-2">
                        <span dir="ltr" className="font-mono text-sm text-content">
                          {row.baseCode}/{row.quoteCode}
                        </span>
                        <Badge tone={row.channel === 'BROKER' ? 'primary' : 'neutral'}>
                          {t(row.channel === 'BROKER' ? 'drawers.broker' : 'drawers.cash')}
                        </Badge>
                        {row.effectiveTo === null && <Badge tone="success">{t('rates.live')}</Badge>}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-end text-sm text-content">
                      <Rate value={row.buyRate} />
                    </td>
                    <td className="px-4 py-2.5 text-end text-sm text-content">
                      <Rate value={row.sellRate} />
                    </td>
                    <td className="hidden px-4 py-2.5 text-end text-xs text-content-tertiary sm:table-cell">
                      <DateText value={row.effectiveFrom} withTime />
                    </td>
                    <td className="hidden px-4 py-2.5 text-end text-xs text-content-tertiary sm:table-cell">
                      {row.effectiveTo ? <DateText value={row.effectiveTo} withTime /> : '—'}
                    </td>
                    <td className="hidden px-4 py-2.5 text-xs text-content-secondary sm:table-cell">
                      {row.createdBy ? ln(row.createdBy, 'fullName') : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ReviewDialog
        open={reviewing}
        lines={ready}
        busy={busy}
        error={error}
        onClose={() => setReviewing(false)}
        onPublish={(input) => void publish(input)}
      />
      <PairHistory pair={historyOf} canManage={canManage} onClose={() => setHistoryOf(null)} onRestore={restore} />

      <Dialog
        open={choosing !== null}
        onClose={() => setChoosing(null)}
        title={t('rates.otherPair')}
        description={t('rates.otherHint')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setChoosing(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={!choosing || choosing.base === choosing.quote}
              onClick={() => {
                if (choosing) show(choosing.base, choosing.quote);
                setChoosing(null);
              }}
            >
              {t('rates.add')}
            </Button>
          </>
        }
      >
        {choosing && (
          <div className="space-y-3">
            <Field label={t('rates.baseCurrency')}>
              {(props) => (
                <Select
                  {...props}
                  options={options}
                  value={choosing.base}
                  onChange={(event) => setChoosing({ ...choosing, base: event.target.value })}
                />
              )}
            </Field>
            <Field label={t('rates.quoteCurrency')}>
              {(props) => (
                <Select
                  {...props}
                  options={options}
                  value={choosing.quote}
                  onChange={(event) => setChoosing({ ...choosing, quote: event.target.value })}
                />
              )}
            </Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}

function Th({
  children,
  align,
  hideOnMobile,
}: {
  children: React.ReactNode;
  align?: 'end';
  hideOnMobile?: boolean;
}) {
  return (
    <th
      className={cn(
        'px-4 py-2 text-xs font-medium text-content-secondary',
        align === 'end' ? 'text-end' : 'text-start',
        hideOnMobile && 'hidden sm:table-cell',
      )}
    >
      {children}
    </th>
  );
}
