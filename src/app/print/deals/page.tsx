import type { Metadata } from 'next';
import { requirePagePermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { prisma } from '@/core/db/prisma';
import { formatDateTime } from '@/i18n/format';
import { toDecimalString } from '@/core/money/money';
import * as settings from '@/modules/settings/settings.service';
import { Paperclip } from 'lucide-react';
import { NOTICES_REACH, dealLogPrint, isLogTab, noticesOf, type LogRow } from '@/modules/exchange/deal-log.service';
import { BRAND } from '@/app/_shell/brand';
import { AutoPrint } from '../receipt/[id]/auto-print';

export const metadata: Metadata = { title: 'Movements log', robots: { index: false } };
export const dynamic = 'force-dynamic';

const ZONE = 'Asia/Hebron';
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE });

/**
 * The tellers' movements log on paper, and by the same route as a PDF: the
 * manager's log with the filters it had on screen, every row they leave, and
 * the same totals. A page the browser prints, as the receipts and reports are,
 * because that is the only way the Arabic comes out readable.
 */
export default async function DealsPrintPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requirePagePermission('exchange.transaction.viewAll');
  const query = await searchParams;
  const { t, locale, isRtl } = await getTranslator();
  const say = (key: string, params?: Record<string, string | number>) => t(key as never, params as never) as string;

  const when = (text?: string) => {
    if (!text) return undefined;
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? undefined : date;
  };
  const tab = query.tab && isLogTab(query.tab) ? query.tab : 'ALL';
  // The file with notices: every row's pictures after the table, so fewer rows.
  const withNotices = query.notices === '1';
  const filter = {
    tab,
    status: query.status || undefined,
    currency: query.currency || undefined,
    search: query.search?.slice(0, 100) || undefined,
    from: when(query.from),
    to: when(query.to),
    tellerId: query.tellerId || undefined,
  };

  const [log, companyName, currencies, teller] = await Promise.all([
    dealLogPrint(filter, session.user as never),
    settings.getString(locale === 'ar' ? 'company.name.ar' : 'company.name.en').catch(() => t('app.name')),
    prisma.currency.findMany({ select: { code: true, decimals: true } }),
    filter.tellerId
      ? prisma.user.findUnique({ where: { id: filter.tellerId }, select: { fullNameAr: true, fullNameEn: true } })
      : null,
  ]);
  const rows = withNotices ? log.rows.slice(0, NOTICES_REACH) : log.rows;
  const notices = withNotices ? await noticesOf(rows) : new Map<string, { received: string[]; delivered: string[] }>();
  const noticesFor = (row: LogRow) => {
    const found = notices.get(`${row.kind}:${row.id}`);
    return found && (found.received.length > 0 || found.delivered.length > 0) ? found : null;
  };
  const carrying = rows.map((row, index) => ({ row, index, found: noticesFor(row) })).filter((item) => item.found);
  const capped = log.total > rows.length;
  const decimalsOf = new Map(currencies.map((currency) => [currency.code, currency.decimals]));
  // Grouped in thousands, so a long figure reads at a glance on paper.
  const money = (amount: string, currency: string) =>
    `${toDecimalString(BigInt(amount), decimalsOf.get(currency) ?? 2).replace(/^(-?\d+)/, (whole) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ','))} ${currency}`;
  const nameOf = (person: { fullNameAr: string; fullNameEn: string }) =>
    (locale === 'ar' ? person.fullNameAr : person.fullNameEn) || person.fullNameAr;
  const labelled = (key: string, fallback: string) => {
    const label = say(key);
    return label === key ? fallback : label;
  };

  const period =
    filter.from || filter.to
      ? say('reports.printedPeriod', {
          from: filter.from ? DAY.format(filter.from) : '…',
          to: filter.to ? DAY.format(filter.to) : '…',
        })
      : null;
  // Asked for as a day's or a week's file: said in large under the title.
  const asked = query.period === 'day' || query.period === 'week' ? query.period : null;
  // The days as chosen on the screen ("2026-12-19"), named as they are, whatever the clock of the device.
  const LONG = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const dayOf = (key?: string) => (key && /^\d{4}-\d{2}-\d{2}$/.test(key) ? LONG.format(new Date(`${key}T12:00:00Z`)) : null);
  const [first, last] = [dayOf(query.first), dayOf(query.last)];
  const heading =
    asked === 'day' && first
      ? say('dealLog.dailyTitle', { date: first })
      : asked === 'week' && first && last
        ? say('dealLog.weeklyTitle', { from: first, to: last })
        : null;
  const chosen = [
    tab !== 'ALL' ? say(`dealLog.tab${tab}`) : null,
    filter.status ? labelled(`transactions.status.${filter.status}`, filter.status) : null,
    filter.currency ?? null,
    filter.search ? `«${filter.search}»` : null,
  ].filter(Boolean);

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="mx-auto max-w-[1100px] p-6 text-black">
      {/* Made into a file on the server: printed there, not here. */}
      {query.file !== '1' && <AutoPrint wait={withNotices ? 90_000 : 3000} />}

      <header className="mb-4 flex items-center gap-4 border-b border-black/30 pb-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- a fixed asset, on a page made to be printed. */}
        <img src={BRAND.logoSmall} alt="" width={48} height={48} className="size-12" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-bold">{companyName}</p>
          <p className="text-sm font-semibold">
            {say('dealLog.pdfTitle')}
            {withNotices && <span className="font-normal"> — {say('dealLog.withNoticesTitle')}</span>}
          </p>
          {heading && <p className="mt-0.5 text-base font-bold">{heading}</p>}
          <p className="text-sm">
            {say('dealLog.teller')}: {teller ? nameOf(teller) : say('dealLog.allTellers')}
          </p>
        </div>
        <div className="text-end text-xs">
          {period && <p>{period}</p>}
          <p>{say('reports.printedOn', { date: formatDateTime(new Date(), locale, ZONE) })}</p>
          <p>{say('dealLog.count', { count: log.total })}</p>
        </div>
      </header>

      {chosen.length > 0 && (
        <p className="mb-3 text-xs">
          {say('dealLog.filters')}: {chosen.join(' · ')}
        </p>
      )}

      {/* --- What came in and what went out, as on the screen --- */}
      <h2 className="mb-1 text-sm font-bold">{say('dealLog.totalsTitle')}</h2>
      {log.totals.length === 0 ? (
        <p className="mb-4 text-xs">{say('dealLog.noTotals')}</p>
      ) : (
        <table className="mb-1 border-collapse text-[11px]">
          <thead>
            <tr>
              {['dealLog.currency', 'dealLog.received', 'dealLog.paid'].map((key) => (
                <th key={key} className="border border-black/40 bg-black/5 px-3 py-1 text-start font-semibold">
                  {say(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {log.totals.map((total) => (
              <tr key={total.currency}>
                <td className="border border-black/25 px-3 py-1 font-semibold" dir="ltr">{total.currency}</td>
                <td className="border border-black/25 px-3 py-1 text-end tabular-nums" dir="ltr">{money(total.received, total.currency)}</td>
                <td className="border border-black/25 px-3 py-1 text-end tabular-nums" dir="ltr">{money(total.paid, total.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mb-4 text-[10px] text-black/60">{say('dealLog.totalsHint')}</p>

      {/* --- Every movement --- */}
      {rows.length === 0 ? (
        <p className="py-10 text-center text-sm">{say('dealLog.empty')}</p>
      ) : (
        <table className="w-full border-collapse text-[10.5px]">
          <thead>
            <tr>
              {[
                '#',
                say('dealLog.time'),
                say('dealLog.type'),
                say('dealLog.reference'),
                say('dealLog.nameAccount'),
                say('dealLog.received'),
                say('dealLog.paid'),
                ...(teller ? [] : [say('dealLog.by')]),
                say('dealLog.status'),
              ].map((label, index) => (
                <th key={index} className="border border-black/40 bg-black/5 px-1.5 py-1 text-start font-semibold">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const undone = row.status === 'REVERSED' || row.tiktok?.deleted;
              return (
                <tr key={`${row.kind}-${row.id}`} className={undone ? 'text-black/50 line-through' : undefined}>
                  <td className="border border-black/25 px-1.5 py-0.5 tabular-nums">
                    <span className="inline-flex items-center gap-0.5">
                      {index + 1}
                      {withNotices && noticesFor(row) && <Paperclip className="size-2.5" aria-label={say('dealLog.hasNotices')} />}
                    </span>
                  </td>
                  <td className="whitespace-nowrap border border-black/25 px-1.5 py-0.5 tabular-nums">
                    {formatDateTime(row.createdAt, locale, ZONE)}
                  </td>
                  <td className="border border-black/25 px-1.5 py-0.5">
                    {row.kind === 'tiktok' ? say('dealLog.tabTIKTOK') : labelled(`transactions.type.${row.type}`, row.type)}
                  </td>
                  <td className="whitespace-nowrap border border-black/25 px-1.5 py-0.5" dir="ltr">{row.reference ?? '—'}</td>
                  <td className="border border-black/25 px-1.5 py-0.5">
                    {[row.name, row.account, row.tiktok?.channel].filter(Boolean).join(' · ') || '—'}
                  </td>
                  <td className="whitespace-nowrap border border-black/25 px-1.5 py-0.5 text-end tabular-nums" dir="ltr">
                    {money(row.fromAmount, row.fromCurrency)}
                  </td>
                  <td className="whitespace-nowrap border border-black/25 px-1.5 py-0.5 text-end tabular-nums" dir="ltr">
                    {money(row.toAmount, row.toCurrency)}
                  </td>
                  {!teller && <td className="border border-black/25 px-1.5 py-0.5">{nameOf(row.createdBy)}</td>}
                  <td className="whitespace-nowrap border border-black/25 px-1.5 py-0.5">
                    {row.tiktok?.deleted ? say('dealLog.deleted') : labelled(`transactions.status.${row.status}`, row.status)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {capped && (
        <p className="mt-3 text-xs">{say('dealLog.printCapped', { shown: rows.length, total: log.total })}</p>
      )}

      {/* --- The notices, one card a movement, after the table --- */}
      {withNotices && rows.length > 0 && (
        <section className="mt-6 break-before-page">
          <h2 className="mb-1 text-base font-bold">{say('dealLog.noticesTitle')}</h2>
          <p className="mb-4 text-[11px] text-black/60">
            {carrying.length > 0 ? say('dealLog.noticesHint', { count: carrying.length }) : say('dealLog.noticesNone')}
          </p>
          {carrying.map(({ row, index, found }) => {
            const undone = row.status === 'REVERSED' || row.tiktok?.deleted;
            const side = (label: string, refs: string[]) => (
              <div className="min-w-0 p-3">
                <p className="mb-2 text-[11px] font-bold">{label}</p>
                {refs.length === 0 ? (
                  <p className="rounded border border-dashed border-black/25 py-8 text-center text-[11px] text-black/45">
                    {say('dealLog.noNotice')}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {refs.map((ref) => (
                      // eslint-disable-next-line @next/next/no-img-element -- a stored photo, on a page made to be printed.
                      <img
                        key={ref}
                        src={`/api/manage/transactions/log/notice/${ref}`}
                        alt={label}
                        className="mx-auto block max-h-[10cm] w-auto max-w-full rounded border border-black/15 object-contain"
                      />
                    ))}
                  </div>
                )}
              </div>
            );
            return (
              <article key={`${row.kind}-${row.id}`} className="mb-4 break-inside-avoid overflow-hidden rounded-md border border-black/35">
                <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-b border-black/25 bg-black/[0.04] px-3 py-2 text-[11px]">
                  <div className="min-w-0">
                    <p className="font-bold">
                      <span className="tabular-nums">#{index + 1}</span>
                      {' · '}
                      {row.kind === 'tiktok' ? say('dealLog.tabTIKTOK') : labelled(`transactions.type.${row.type}`, row.type)}
                      {row.reference && (
                        <>
                          {' · '}
                          <span dir="ltr">{row.reference}</span>
                        </>
                      )}
                      {undone && <span className="ms-2 rounded border border-black/40 px-1 font-normal">{row.tiktok?.deleted ? say('dealLog.deleted') : labelled('transactions.status.REVERSED', 'REVERSED')}</span>}
                    </p>
                    <p className="mt-0.5">
                      {row.name ?? '—'}
                      {row.account && (
                        <>
                          {' · '}
                          <span dir="ltr">{row.account}</span>
                        </>
                      )}
                      {row.tiktok?.channel ? ` · ${row.tiktok.channel}` : ''}
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="tabular-nums">{formatDateTime(row.createdAt, locale, ZONE)}</p>
                    <p className="mt-0.5">
                      {say('dealLog.received')}: <span className="tabular-nums" dir="ltr">{money(row.fromAmount, row.fromCurrency)}</span>
                      {' · '}
                      {say('dealLog.paid')}: <span className="tabular-nums" dir="ltr">{money(row.toAmount, row.toCurrency)}</span>
                    </p>
                    <p className="mt-0.5 text-black/70">{say('dealLog.by')}: {nameOf(row.createdBy)}</p>
                  </div>
                </header>
                <div className="grid grid-cols-2 divide-x divide-black/15 rtl:divide-x-reverse">
                  {side(say('dealLog.noticeReceived'), found!.received)}
                  {side(say('dealLog.noticeDelivered'), found!.delivered)}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* Only on screen: the person at the printer does not need telling. */}
      <p className="mt-4 text-center text-xs text-black/60 print:hidden">{say('reports.pdfHint')}</p>
    </div>
  );
}
