'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError, queryString } from '@/lib/api-client';
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, PageHeader } from '@/ui/primitives';
import { DateText, Money } from '@/ui/display';
import { useToast } from '@/ui/overlay';
import { CATEGORY_KEYS, type Category } from '@/modules/exchange/transaction-types';
import {
  CategoryCards,
  OperationsList,
  PeriodPicker,
  SpecialPrices,
  usePeriod,
  type Amount as ScaledAmount,
  type SpecialPriceDeal,
  type TypeTotals,
} from '@/app/_activity/parts';
import { DailyLedger } from '@/app/_activity/daily-ledger';

/**
 * What I did, and what it did to what I hold.
 *
 * ## The balances come first
 *
 * A teller's working question is "where do I stand", and the answer is the
 * balances in his hands — the same ones he will be counted on tonight. So they
 * open the page, split by why each moved: what the treasury handed him and
 * what he gave back frame the day; what came in and went out on his operations
 * is the day. Their difference is the one line that is his work.
 *
 * ## The same figures his manager sees
 *
 * The cards and the list are the manager's own components, fed the same
 * service narrowed to him. A teller who checks his report against the
 * manager's screen must find the same number, or the report is worse than none.
 */

interface Summary {
  counts: Record<Category, number>;
  total: number;
  reversed: number;
  lastAt: string | null;
}

interface Balance {
  currency: string;
  kind: string;
  decimals: number;
  handedIn: string;
  tradeIn: string;
  tradeOut: string;
  handedBack: string;
  other: string;
  balance: string;
}

/** A TikTok withdrawal of mine, as the movements log gives it. */
interface TiktokRow {
  id: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  createdAt: string;
  name: string | null;
  account: string | null;
  tiktok?: { channel: string; rateText: string | null; egpText: string | null; deleted: boolean };
}

interface TiktokLog {
  rows: TiktokRow[];
  total: number;
  page: number;
  pageCount: number;
  totals: { currency: string; received: string; paid: string }[];
}

const TIKTOK_PAGE = 50;

interface Report {
  summary: Summary | null;
  types: TypeTotals[];
  specialPrices: SpecialPriceDeal[];
  specialConceded: ScaledAmount[];
  balances: Balance[];
}

/** What to call a kind of balance — the drawers screen's own words. */
function kindLabel(kind: string) {
  if (kind === 'EWALLET') return 'drawers.ewallet' as const;
  if (kind === 'WALLET_DUE') return 'drawers.walletDue' as const;
  if (kind === 'BROKER') return 'drawers.broker' as const;
  if (kind === 'CORRESPONDENT') return 'drawers.correspondent' as const;
  if (kind === 'PAYPAL') return 'drawers.paypal' as const;
  if (kind === 'DIFFERENCE') return 'drawers.difference' as const;
  if (kind === 'RECEIVABLE') return 'drawers.receivable' as const;
  return 'drawers.cash' as const;
}

export function MyReportView({ userId }: { userId: string }) {
  const { t } = useLocale();
  const toast = useToast();

  const period = usePeriod();
  const { range } = period;

  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReport(
        await api.get<Report>(
          `/api/my/activity${queryString({
            from: range.from.toISOString(),
            to: range.to.toISOString(),
          })}`,
        ),
      );
    } catch (error) {
      toast.error(
        t('errors.title'),
        error instanceof ApiError ? error.message : t('errors.generic'),
      );
    } finally {
      setLoading(false);
    }
  }, [range, t, toast]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  // My TikTok withdrawals in the period: not deals, so read from the movements log, narrowed to me.
  const [tiktok, setTiktok] = useState<TiktokLog | null>(null);
  const [tiktokLoading, setTiktokLoading] = useState(false);
  const loadTiktok = useCallback(
    async (page: number) => {
      setTiktokLoading(true);
      try {
        const found = await api.get<TiktokLog>(
          `/api/manage/transactions/log${queryString({
            tab: 'TIKTOK',
            tellerId: userId,
            from: range.from.toISOString(),
            to: range.to.toISOString(),
            page,
            pageSize: TIKTOK_PAGE,
          })}`,
        );
        setTiktok((before) => (page === 1 || !before ? found : { ...found, rows: [...before.rows, ...found.rows] }));
      } catch (error) {
        toast.error(t('errors.title'), error instanceof ApiError ? error.message : t('errors.generic'));
      } finally {
        setTiktokLoading(false);
      }
    },
    [range, t, toast, userId],
  );

  useEffect(() => {
    void loadTiktok(1);
  }, [loadTiktok, reloadKey]);

  const summary = report?.summary;

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('myReport.title')}
        description={t('myReport.subtitle')}
        actions={
          <Button
            variant="secondary"
            icon={<RefreshCw />}
            onClick={() => setReloadKey((key) => key + 1)}
            loading={loading}
          >
            {t('common.refresh')}
          </Button>
        }
      />

      <Card>
        <CardBody>
          <PeriodPicker period={period} />
        </CardBody>
      </Card>

      {/* --- At a glance ----------------------------------------------------- */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label={t('myReport.operations')} value={(summary?.total ?? 0) + (tiktok?.total ?? 0)} strong />
        {CATEGORY_KEYS.map((key) => (
          <Stat key={key} label={t(`activity.category.${key}`)} value={summary?.counts[key] ?? 0} />
        ))}
        <Stat label={t('myReport.tiktok')} value={tiktok?.total ?? 0} />
      </div>
      {summary && (summary.reversed > 0 || summary.lastAt) && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-content-secondary">
          {summary.reversed > 0 && (
            <Badge tone="warning">{t('activity.reversedCount', { count: summary.reversed })}</Badge>
          )}
          {summary.lastAt && (
            <span>
              {t('activity.last')}: <DateText value={summary.lastAt} withTime />
            </span>
          )}
        </div>
      )}

      {/* --- Where I stand ---------------------------------------------------- */}
      <Card>
        <CardHeader title={t('myReport.balances')} description={t('myReport.balancesHint')} />
        <CardBody className="p-0">
          {!report || report.balances.length === 0 ? (
            <EmptyState title={loading ? t('common.loading') : t('myReport.noBalances')} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[48rem] border-collapse text-sm">
                <thead>
                  <tr className="bg-surface-sunken text-xs text-content-secondary">
                    <th className="px-3 py-2 text-start font-medium">{t('myReport.balance')}</th>
                    <th className="px-3 py-2 text-end font-medium">{t('myReport.handedIn')}</th>
                    <th className="px-3 py-2 text-end font-medium">{t('myReport.tradeIn')}</th>
                    <th className="px-3 py-2 text-end font-medium">{t('myReport.tradeOut')}</th>
                    <th className="px-3 py-2 text-end font-medium">{t('myReport.net')}</th>
                    <th className="px-3 py-2 text-end font-medium">{t('myReport.handedBack')}</th>
                    <th className="px-3 py-2 text-end font-medium">{t('myReport.now')}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.balances.map((row) => {
                    const net = BigInt(row.tradeIn) - BigInt(row.tradeOut);
                    const other = BigInt(row.other);
                    return (
                      <tr
                        key={`${row.currency}:${row.kind}`}
                        className="border-t border-border-subtle"
                      >
                        <td className="px-3 py-2">
                          <span className="font-medium ltr-content">{row.currency}</span>
                          <span className="ms-2 text-xs text-content-tertiary">
                            {t(kindLabel(row.kind))}
                          </span>
                          {other !== 0n && (
                            <div className="text-xs text-content-tertiary">
                              {t('myReport.other')}:{' '}
                              <Money value={other} decimals={row.decimals} colored signed />
                            </div>
                          )}
                        </td>
                        <Cell value={row.handedIn} decimals={row.decimals} />
                        <Cell value={row.tradeIn} decimals={row.decimals} />
                        <Cell value={row.tradeOut} decimals={row.decimals} />
                        <td className="px-3 py-2 text-end font-semibold tabular-nums ltr-content">
                          <Money value={net} decimals={row.decimals} colored signed />
                        </td>
                        <Cell value={row.handedBack} decimals={row.decimals} />
                        <td className="px-3 py-2 text-end font-bold tabular-nums ltr-content">
                          <Money value={row.balance} decimals={row.decimals} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {/* --- My work, by kind ------------------------------------------------- */}
      {report && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-content">{t('myReport.summary')}</h2>
          <CategoryCards types={report.types} />
        </section>
      )}

      {/* --- My deals at a special price, apart from the rest ---------------- */}
      {report && (
        <SpecialPrices
          deals={report.specialPrices}
          conceded={report.specialConceded}
          showStaff={false}
          title={t('activity.specialTitle')}
          linkable={false}
        />
      )}

      {/* Day by day: what each came to, and what was owed when it ended. */}
      <DailyLedger days={30} refreshKey={reloadKey} />

      {/* --- My TikTok withdrawals ------------------------------------------- */}
      <Card className="overflow-hidden">
        <CardHeader
          title={t('myReport.tiktokList')}
          description={
            tiktok && tiktok.totals.length > 0 ? (
              <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{t('myReport.tiktokTotal')}:</span>
                {tiktok.totals.map((total) => (
                  <span key={total.currency} className="ltr-content">
                    {BigInt(total.received) > 0n && <Money value={total.received} currency={total.currency} />}
                    {BigInt(total.received) > 0n && BigInt(total.paid) > 0n && ' · '}
                    {BigInt(total.paid) > 0n && (
                      <>
                        {t('myReport.tiktokPaid')} <Money value={total.paid} currency={total.currency} />
                      </>
                    )}
                  </span>
                ))}
              </span>
            ) : (
              t('myReport.tiktokHint')
            )
          }
        />
        {tiktok && tiktok.rows.length === 0 && !tiktokLoading ? (
          <EmptyState title={t('myReport.tiktokEmpty')} />
        ) : (
          <ul className="divide-y divide-border-subtle">
            {tiktok?.rows.map((row) => (
              <li key={row.id} className={row.tiktok?.deleted ? 'opacity-60' : undefined}>
                <div className="flex items-center gap-3 px-4 py-3">
                  <a href={`/api/tiktok/${row.id}/photo`} target="_blank" rel="noopener noreferrer" className="shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, opened full size on a tap. */}
                    <img
                      src={`/api/tiktok/${row.id}/photo`}
                      alt=""
                      loading="lazy"
                      className="size-11 rounded-lg object-cover ring-1 ring-border-subtle"
                    />
                  </a>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-content">{row.name ?? '—'}</span>
                    <span className="mt-0.5 block truncate text-xs text-content-tertiary">
                      {[row.tiktok?.channel, row.account, row.tiktok?.rateText].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="shrink-0 space-y-1 text-end">
                    <Money value={row.fromAmount} currency={row.fromCurrency} className="block text-sm font-bold" />
                    {(row.toCurrency !== row.fromCurrency || row.toAmount !== row.fromAmount) && (
                      <span className="block text-xs text-content-tertiary">
                        → <Money value={row.toAmount} currency={row.toCurrency} />
                      </span>
                    )}
                    <span className="flex items-center justify-end gap-2">
                      {row.tiktok?.deleted && (
                        <Badge tone="danger" dot>
                          {t('dealLog.deleted')}
                        </Badge>
                      )}
                      <span className="text-xs text-content-tertiary">
                        <DateText value={row.createdAt} withTime />
                      </span>
                    </span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
        {tiktokLoading && (
          <div className="flex justify-center py-4 text-content-tertiary">
            <Loader2 className="size-5 animate-spin" />
          </div>
        )}
        {!tiktokLoading && tiktok && tiktok.page < tiktok.pageCount && (
          <div className="border-t border-border-subtle p-3 text-center">
            <Button variant="secondary" onClick={() => void loadTiktok(tiktok.page + 1)}>
              {t('dealLog.loadMore')}
            </Button>
          </div>
        )}
      </Card>

      <OperationsList
        range={range}
        createdById={userId}
        showStaff={false}
        title={t('myReport.list')}
        reloadKey={reloadKey}
      />
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <Card>
      <CardBody className="py-3">
        <p className="text-xs text-content-secondary">{label}</p>
        <p
          className={
            strong
              ? 'mt-1 text-2xl font-bold tabular-nums text-content'
              : 'mt-1 text-xl font-semibold tabular-nums text-content'
          }
        >
          {value}
        </p>
      </CardBody>
    </Card>
  );
}

/** A figure that is zero most days, drawn quietly when it is. */
function Cell({ value, decimals }: { value: string; decimals: number }) {
  return (
    <td className="px-3 py-2 text-end tabular-nums ltr-content">
      {BigInt(value) === 0n ? (
        <span className="text-content-tertiary">—</span>
      ) : (
        <Money value={value} decimals={decimals} />
      )}
    </td>
  );
}
