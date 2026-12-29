'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDownLeft, ArrowUpRight, FileDown, Loader2, Paperclip, Pencil, Printer, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError, queryString } from '@/lib/api-client';
import { Badge, Button, Card, EmptyState, PageHeader } from '@/ui/primitives';
import { DateText, Money, StatusBadge, TransactionTypeBadge } from '@/ui/display';
import { ConfirmDialog, Dialog, useToast } from '@/ui/overlay';
import { ANY_DAY, DateRangePicker, keyOf, type DayRange } from '@/ui/date-range-picker';
import { PillSelect } from '@/ui/pill-select';
import { shrinkPhoto } from '@/ui/proof-photo';
import { cn } from '@/ui/utils';
import { TiktokEdit } from './tiktok-edit';
import { NoticesExportDialog, type NoticesPeriod } from './notices-export-dialog';

/**
 * The teller's log: what they recorded, sorted into the office's words.
 *
 * The work screens no longer end in a list of the latest — this is where a
 * teller looks back. Tabs split the work by kind and say how many of each the
 * filters leave; the totals say what came in and what went out per currency;
 * a row opens the deal, or for a TikTok withdrawal its photos and what can
 * still be done to it.
 */

type Tab = 'ALL' | 'EXCHANGE' | 'REMITTANCE' | 'USDT' | 'TIKTOK';
const TABS: Tab[] = ['ALL', 'USDT', 'REMITTANCE', 'TIKTOK', 'EXCHANGE'];
const CURRENCIES = ['ILS', 'USD', 'USDT', 'JOD', 'EUR', 'EGP'];
const STATUSES = ['POSTED', 'PENDING_TRANSFER', 'REVERSED'];
const PAGE = 30;
const MAX_EXTRA = 4;

interface Row {
  kind: 'deal' | 'tiktok';
  id: string;
  reference: string | null;
  type: string;
  status: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  createdAt: string;
  createdBy: { fullNameAr: string; fullNameEn: string };
  name: string | null;
  account: string | null;
  tiktok?: {
    channel: string;
    rateText: string | null;
    egpText: string | null;
    photos: { id: string }[];
    deleted: boolean;
  };
}

interface LogResponse {
  rows: Row[];
  total: number;
  page: number;
  pageCount: number;
  counts: Record<Tab, number>;
  totals: { currency: string; received: string; paid: string }[];
  capped: boolean;
}

const tabLabel = {
  ALL: 'dealLog.tabAll',
  EXCHANGE: 'dealLog.tabEXCHANGE',
  REMITTANCE: 'dealLog.tabREMITTANCE',
  USDT: 'dealLog.tabUSDT',
  TIKTOK: 'dealLog.tabTIKTOK',
} as const;

/** The start of a day's key and the end of it, in the browser's clock. */
function bounds(range: DayRange) {
  const start = (key: string) => {
    const [y, m, d] = key.split('-').map(Number) as [number, number, number];
    return new Date(y, m - 1, d);
  };
  return {
    from: range.from ? start(range.from).toISOString() : undefined,
    to: range.to ? new Date(start(range.to).getTime() + 86_400_000 - 1).toISOString() : undefined,
  };
}

const today = (): DayRange => ({ from: keyOf(new Date()), to: keyOf(new Date()) });

export function DealLogView({
  permissions,
  seesAll,
  tellers = [],
  initialSearch = '',
}: {
  permissions: string[];
  seesAll: boolean;
  /** Whom the manager may narrow the log to. */
  tellers?: { id: string; fullNameAr: string; fullNameEn: string }[];
  /** A customer's code, from the global search: their deals on every day. */
  initialSearch?: string;
}) {
  const { t, ln } = useLocale();
  const router = useRouter();
  const toast = useToast();
  const canPrint = permissions.includes('exchange.receipt.print');
  const canDelete = permissions.includes('exchange.transaction.reverse');

  const [tab, setTab] = useState<Tab>('ALL');
  const [days, setDays] = useState<DayRange>(() => (initialSearch ? ANY_DAY : today()));
  const [status, setStatus] = useState<string | null>(null);
  const [currency, setCurrency] = useState<string | null>(null);
  const [teller, setTeller] = useState<string | null>(null);
  const [typed, setTyped] = useState(initialSearch);
  const [search, setSearch] = useState(initialSearch.trim());
  const [data, setData] = useState<LogResponse | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Row | null>(null);
  /** The file with notices asked for: which day or week first. */
  const [askingPeriod, setAskingPeriod] = useState(false);
  const asked = useRef(0);

  // What was typed is searched once the teller pauses.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(typed.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const load = useCallback(
    async (nextPage: number) => {
      const ticket = ++asked.current;
      setLoading(true);
      try {
        const result = await api.get<LogResponse>(
          `/api/manage/transactions/log${queryString({
            tab,
            status: status ?? '',
            currency: currency ?? '',
            tellerId: seesAll ? (teller ?? '') : '',
            search,
            ...bounds(days),
            page: nextPage,
            pageSize: PAGE,
          })}`,
        );
        if (ticket !== asked.current) return;
        setData(result);
        setPage(nextPage);
        setRows((current) => (nextPage === 1 ? result.rows : [...current, ...result.rows]));
      } catch (error) {
        if (ticket !== asked.current) return;
        toast.error(t('errors.title'), error instanceof ApiError ? error.message : t('errors.generic'));
      } finally {
        if (ticket === asked.current) setLoading(false);
      }
    },
    [tab, status, currency, teller, seesAll, search, days, t, toast],
  );

  useEffect(() => {
    void load(1);
  }, [load]);

  /**
   * The same filters, as a PDF file made on the server and saved on the device.
   * With notices: the same file, each movement's receipts after the table. With
   * a period, the day or the week chosen instead of the screen's days, named so
   * on the paper and in the file's name.
   */
  const [downloading, setDownloading] = useState<'plain' | 'notices' | null>(null);
  const exportPdf = async (notices = false, chosen?: { range: DayRange; period: NoticesPeriod }) => {
    if (downloading) return;
    const range = chosen?.range ?? days;
    const query = queryString({
      tab,
      status: status ?? '',
      currency: currency ?? '',
      tellerId: teller ?? '',
      search,
      ...bounds(range),
      ...(notices ? { notices: '1' } : {}),
      ...(chosen ? { period: chosen.period } : {}),
      first: range.from ?? '',
      last: range.to ?? '',
    });
    setDownloading(notices ? 'notices' : 'plain');
    toast.toast({ tone: 'neutral', title: t('dealLog.pdfMaking'), description: notices ? t('dealLog.pdfMakingLong') : undefined });
    try {
      const response = await fetch(`/api/manage/transactions/log/pdf${query}`, { credentials: 'same-origin' });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { messageKey?: string } } | null;
        const key = body?.error?.messageKey;
        throw new Error(key ? t(key as never) : t('dealLog.pdfFailed'));
      }
      const blob = await response.blob();
      // The name the server gave it: the day or the week, and whether the notices are in it.
      const disposition = response.headers.get('content-disposition') ?? '';
      const named = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1];
      const name = named ? decodeURIComponent(named) : 'movements.pdf';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      // Isolated, so the Arabic name and its date and .pdf read in their own order.
      toast.success(t('dealLog.pdfSaved'), `\u2068${name}\u2069`);
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof Error && cause.message ? cause.message : t('dealLog.pdfFailed'));
    } finally {
      setDownloading(null);
    }
  };

  const filtered = teller !== null || status !== null || currency !== null || search !== '' || days.from !== today().from || days.to !== today().to;
  const clear = () => {
    setStatus(null);
    setCurrency(null);
    setTeller(null);
    setTyped('');
    setSearch('');
    setDays(today());
  };

  const statusLabel = (row: Row) =>
    row.kind === 'tiktok' && row.tiktok?.deleted ? (
      <Badge tone="danger" dot>
        {t('dealLog.deleted')}
      </Badge>
    ) : (
      <StatusBadge status={row.status} />
    );

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('dealLog.title')}
        description={t('dealLog.subtitle')}
        actions={
          <div className="flex flex-wrap gap-2">
            {seesAll && (
              <>
                <Button variant="secondary" icon={<FileDown />} loading={downloading === 'plain'} disabled={downloading !== null} onClick={() => void exportPdf()}>
                  {t('dealLog.pdf')}
                </Button>
                <Button variant="secondary" icon={<Paperclip />} loading={downloading === 'notices'} disabled={downloading !== null} onClick={() => setAskingPeriod(true)}>
                  {t('dealLog.pdfNotices')}
                </Button>
                <NoticesExportDialog
                  open={askingPeriod}
                  onClose={() => setAskingPeriod(false)}
                  onExport={(range, period) => void exportPdf(true, { range, period })}
                />
              </>
            )}
            <Button variant="secondary" icon={<RefreshCw />} onClick={() => void load(1)}>
              {t('common.refresh')}
            </Button>
          </div>
        }
      />

      {/* --- Kinds of work, with how many of each --- */}
      <div className="flex max-w-full overflow-x-auto rounded-xl bg-surface-sunken p-1 [scrollbar-width:none] sm:inline-flex" role="tablist">
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              'inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 text-sm font-semibold transition-all sm:px-4',
              tab === key ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
            )}
          >
            {t(tabLabel[key])}
            <span
              className={cn(
                'min-w-[1.5rem] rounded-full px-1.5 text-center text-xs tabular-nums',
                tab === key ? 'bg-primary-subtle text-primary-text' : 'bg-surface/60 text-content-tertiary',
              )}
            >
              {data?.counts[key] ?? '·'}
            </span>
          </button>
        ))}
      </div>

      {/* --- Filters --- */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <label className="relative flex h-10 min-w-0 items-center sm:w-72">
          <Search className="pointer-events-none absolute start-3 size-4 text-content-tertiary" />
          <input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder={t('dealLog.searchPlaceholder')}
            aria-label={t('dealLog.searchPlaceholder')}
            className="h-10 w-full rounded-xl border border-border-base bg-surface ps-9 pe-8 text-sm text-content outline-none focus:border-primary"
          />
          {typed && (
            <button type="button" onClick={() => setTyped('')} aria-label={t('common.clear')} className="absolute end-2 rounded p-1 text-content-tertiary hover:text-content">
              <X className="size-3.5" />
            </button>
          )}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <DateRangePicker value={days} onChange={setDays} className="h-10" />
          {seesAll && tellers.length > 0 && (
            <PillSelect
              value={teller}
              onChange={setTeller}
              label={t('dealLog.teller')}
              placeholder={t('dealLog.allTellers')}
              options={tellers.map((person) => ({ value: person.id, label: ln(person, 'fullName') }))}
            />
          )}
          <PillSelect
            value={status}
            onChange={setStatus}
            label={t('dealLog.status')}
            placeholder={t('dealLog.allStatuses')}
            options={STATUSES.map((value) => ({ value, label: t(`transactions.status.${value}` as never) }))}
          />
          <PillSelect
            value={currency}
            onChange={setCurrency}
            label={t('dealLog.currency')}
            placeholder={t('dealLog.allCurrencies')}
            options={CURRENCIES.map((value) => ({ value, label: value }))}
          />
          {filtered && (
            <button type="button" onClick={clear} className="h-10 rounded-xl px-3 text-sm font-medium text-primary-text hover:bg-primary-subtle">
              {t('dealLog.clear')}
            </button>
          )}
        </div>
      </div>

      {/* --- What came in and what went out --- */}
      {data && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {data.totals.length === 0 ? (
            <p className="text-sm text-content-tertiary col-span-2 sm:col-span-3 lg:col-span-4">{t('dealLog.noTotals')}</p>
          ) : (
            data.totals.map((total) => (
              <div key={total.currency} className="rounded-xl bg-surface px-3 py-2.5 ring-1 ring-border-subtle sm:px-4 sm:py-3">
                <p className="mb-1.5 text-xs font-bold tracking-wide text-content-tertiary ltr-content text-start">{total.currency}</p>
                <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                  <span className="inline-flex items-center gap-1 text-content-secondary">
                    <ArrowDownLeft className="size-3.5 text-success-text" />
                    {t('dealLog.received')}
                  </span>
                  <Money value={total.received} className="font-semibold tabular-nums" />
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-xs sm:text-sm">
                  <span className="inline-flex items-center gap-1 text-content-secondary">
                    <ArrowUpRight className="size-3.5 text-danger-text" />
                    {t('dealLog.paid')}
                  </span>
                  <Money value={total.paid} className="font-semibold tabular-nums" />
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* --- The deals --- */}
      <Card className="overflow-hidden">
        {rows.length === 0 && !loading ? (
          <EmptyState
            title={t('dealLog.empty')}
            description={t('dealLog.emptyHint')}
            action={filtered ? <Button variant="secondary" onClick={clear}>{t('dealLog.clear')}</Button> : undefined}
          />
        ) : (
          <ul className="divide-y divide-border-subtle">
            {rows.map((row) => (
              <li key={`${row.kind}-${row.id}`}>
                <button
                  type="button"
                  onClick={() => (row.kind === 'deal' ? router.push(`/manage/transactions/${row.id}`) : setOpen(row))}
                  className={cn(
                    'flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-surface-hover',
                    row.status === 'REVERSED' && 'opacity-60',
                  )}
                >
                  {row.kind === 'tiktok' && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`/api/tiktok/${row.id}/photo`}
                      alt=""
                      loading="lazy"
                      className="size-11 shrink-0 rounded-lg object-cover ring-1 ring-border-subtle"
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      {row.kind === 'tiktok' ? <Badge tone="primary">{t('dealLog.tabTIKTOK')}</Badge> : <TransactionTypeBadge type={row.type} />}
                      <span className="truncate text-sm font-semibold text-content">{row.name ?? row.reference ?? '—'}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-content-tertiary">
                      {[row.reference, row.account, row.tiktok?.channel, seesAll ? ln(row.createdBy, 'fullName') : null].filter(Boolean).join(' · ')}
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
                      <span className="hidden sm:inline">{statusLabel(row)}</span>
                      <span className="text-xs text-content-tertiary">
                        <DateText value={row.createdAt} withTime />
                      </span>
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {loading && (
          <div className="flex justify-center py-4 text-content-tertiary">
            <Loader2 className="size-5 animate-spin" />
          </div>
        )}
        {!loading && data && page < data.pageCount && (
          <div className="border-t border-border-subtle p-3 text-center">
            <Button variant="secondary" onClick={() => void load(page + 1)}>
              {t('dealLog.loadMore')}
            </Button>
          </div>
        )}
      </Card>
      {data?.capped && <p className="text-xs text-content-tertiary">{t('dealLog.capped')}</p>}

      <TiktokDetail
        row={open}
        onClose={() => setOpen(null)}
        canPrint={canPrint}
        canDelete={canDelete}
        onChanged={() => {
          setOpen(null);
          void load(1);
        }}
        statusLabel={statusLabel}
      />
    </div>
  );
}

/** A TikTok withdrawal: its photos, and what can still be done to it. */
function TiktokDetail({
  row,
  onClose,
  canPrint,
  canDelete,
  onChanged,
  statusLabel,
}: {
  row: Row | null;
  onClose: () => void;
  canPrint: boolean;
  canDelete: boolean;
  onChanged: () => void;
  statusLabel: (row: Row) => React.ReactNode;
}) {
  const { t, ln } = useLocale();
  const toast = useToast();
  const [attaching, setAttaching] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [extra, setExtra] = useState<{ id: string }[]>([]);

  useEffect(() => setExtra(row?.tiktok?.photos ?? []), [row]);

  if (!row?.tiktok) return null;
  const live = !row.tiktok.deleted;

  const failure = (cause: unknown) =>
    toast.error(t('errors.title'), cause instanceof ApiError ? cause.message : t('errors.generic'));

  const attach = async (file: File | undefined) => {
    if (!file) return;
    setAttaching(true);
    try {
      const shrunk = await shrinkPhoto(file);
      const added = await api.post<{ id?: string }>(`/api/tiktok/${row.id}/photos`, { photo: shrunk });
      toast.success(t('tiktok.photoAdded'));
      if (added?.id) setExtra((current) => [...current, { id: added.id! }]);
      else onChanged();
    } catch (cause) {
      failure(cause);
    } finally {
      setAttaching(false);
    }
  };

  const remove = async () => {
    setDeleting(false);
    try {
      await api.delete(`/api/tiktok/${row.id}`);
      toast.success(t('tiktok.deleted'));
      onChanged();
    } catch (cause) {
      failure(cause);
    }
  };

  const facts: [string, React.ReactNode][] = [
    [t('dealLog.beneficiary'), row.name ?? '—'],
    [t('dealLog.account'), row.account ?? '—'],
    [t('dealLog.channel'), row.tiktok.channel || '—'],
    [t('dealLog.rate'), row.tiktok.rateText ?? '—'],
    [t('dealLog.by'), ln(row.createdBy, 'fullName')],
  ];

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={t('dealLog.tiktokTitle')}
        description={<DateText value={row.createdAt} withTime />}
        footer={
          <>
            {canDelete && live && (
              <Button variant="danger" icon={<Trash2 />} onClick={() => setDeleting(true)} className="me-auto">
                {t('common.delete')}
              </Button>
            )}
            {canDelete && live && (
              <Button variant="secondary" icon={<Pencil />} onClick={() => setEditing(true)}>
                {t('common.edit')}
              </Button>
            )}
            {canPrint && live && (
              <Button variant="secondary" icon={<Printer />} onClick={() => window.open(`/print/tiktok/${row.id}`, '_blank')}>
                {t('transactions.printReceipt')}
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>
              {t('common.close')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-sunken px-4 py-3">
            <div>
              <Money value={row.fromAmount} currency={row.fromCurrency} className="block text-lg font-bold" />
              {row.toCurrency !== row.fromCurrency && (
                <span className="text-sm text-content-secondary">
                  → <Money value={row.toAmount} currency={row.toCurrency} />
                </span>
              )}
              {row.tiktok.egpText && <span className="ms-2 text-sm text-content-tertiary ltr-content">{row.tiktok.egpText} EGP</span>}
            </div>
            {statusLabel(row)}
          </div>

          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {facts.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3 border-b border-border-subtle pb-1.5">
                <dt className="text-content-tertiary">{label}</dt>
                <dd className="truncate font-medium text-content">{value}</dd>
              </div>
            ))}
          </dl>

          <div>
            <p className="mb-2 text-xs font-medium text-content-tertiary">{t('dealLog.photos')}</p>
            <div className="flex flex-wrap gap-2">
              <a href={`/api/tiktok/${row.id}/photo`} target="_blank" rel="noopener noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/tiktok/${row.id}/photo`} alt={t('tiktok.photo')} className="size-24 rounded-lg object-cover ring-1 ring-border-subtle" />
              </a>
              {extra.map((photo) => (
                <a key={photo.id} href={`/api/tiktok/${row.id}/photos/${photo.id}`} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/tiktok/${row.id}/photos/${photo.id}`}
                    alt={t('tiktok.extraPhoto')}
                    loading="lazy"
                    className="size-24 rounded-lg object-cover ring-1 ring-border-subtle"
                  />
                </a>
              ))}
              {live && extra.length < MAX_EXTRA && (
                <label
                  title={t('tiktok.addExtraPhoto')}
                  className="flex size-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border-strong text-xs text-content-tertiary transition-colors hover:bg-surface-hover hover:text-content"
                >
                  {attaching ? <Loader2 className="size-5 animate-spin" /> : <Paperclip className="size-5" />}
                  <span className="px-1 text-center">{t('tiktok.addExtraPhoto')}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    disabled={attaching}
                    onChange={(event) => {
                      void attach(event.target.files?.[0]);
                      event.target.value = '';
                    }}
                  />
                </label>
              )}
            </div>
          </div>
        </div>
      </Dialog>
      {editing && (
        <TiktokEdit
          id={row.id}
          open={editing}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onChanged();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={() => void remove()}
        title={t('tiktok.deleteTitle')}
        message={t('tiktok.deleteBody')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        tone="danger"
      />
    </>
  );
}

/** For whoever sees every teller's work: the full list as it was, or this log. */
export function ViewSwitch({ current }: { current: 'list' | 'log' }) {
  const { t } = useLocale();
  return (
    <div className="inline-flex rounded-xl bg-surface-sunken p-1" role="tablist">
      {(
        [
          ['list', '/manage/transactions', t('dealLog.listView')],
          ['log', '/manage/transactions?view=log', t('dealLog.logView')],
        ] as const
      ).map(([key, href, label]) => (
        <Link
          key={key}
          href={href}
          role="tab"
          aria-selected={current === key}
          className={cn(
            'inline-flex h-8 items-center rounded-lg px-3 text-sm font-semibold transition-all',
            current === key ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
          )}
        >
          {label}
        </Link>
      ))}
    </div>
  );
}
