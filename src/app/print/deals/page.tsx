import type { Metadata } from 'next';
import { requirePagePermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { prisma } from '@/core/db/prisma';
import { formatDateTime } from '@/i18n/format';
import { toDecimalString } from '@/core/money/money';
import * as settings from '@/modules/settings/settings.service';
import { dealLogPrint, isLogTab } from '@/modules/exchange/deal-log.service';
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
  const chosen = [
    tab !== 'ALL' ? say(`dealLog.tab${tab}`) : null,
    filter.status ? labelled(`transactions.status.${filter.status}`, filter.status) : null,
    filter.currency ?? null,
    filter.search ? `«${filter.search}»` : null,
  ].filter(Boolean);

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="mx-auto max-w-[1100px] p-6 text-black">
      <AutoPrint />

      <header className="mb-4 flex items-center gap-4 border-b border-black/30 pb-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- a fixed asset, on a page made to be printed. */}
        <img src={BRAND.logoSmall} alt="" width={48} height={48} className="size-12" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-bold">{companyName}</p>
          <p className="text-sm font-semibold">{say('dealLog.pdfTitle')}</p>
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
      {log.rows.length === 0 ? (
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
            {log.rows.map((row, index) => {
              const undone = row.status === 'REVERSED' || row.tiktok?.deleted;
              return (
                <tr key={`${row.kind}-${row.id}`} className={undone ? 'text-black/50 line-through' : undefined}>
                  <td className="border border-black/25 px-1.5 py-0.5 tabular-nums">{index + 1}</td>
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

      {log.capped && (
        <p className="mt-3 text-xs">{say('dealLog.printCapped', { shown: log.rows.length, total: log.total })}</p>
      )}

      {/* Only on screen: the person at the printer does not need telling. */}
      <p className="mt-4 text-center text-xs text-black/60 print:hidden">{say('reports.pdfHint')}</p>
    </div>
  );
}
