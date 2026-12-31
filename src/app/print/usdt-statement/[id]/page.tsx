import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requirePageAnyPermission } from '@/modules/auth/context';
import { isAppError } from '@/core/errors/app-error';
import { usdtStatement } from '@/modules/usdt/customer-profile.service';
import { formatFigure } from '@/modules/whatsapp/report-command';
import { currencyName, hasArabicName } from '@/modules/whatsapp/currency-name';
import * as settings from '@/modules/settings/settings.service';
import { BRAND } from '@/app/_shell/brand';
import { AutoPrint } from '../../receipt/[id]/auto-print';

export const metadata: Metadata = { title: 'USDT statement', robots: { index: false } };
export const dynamic = 'force-dynamic';

const ZONE = 'Asia/Hebron';
const when = (date: Date) =>
  `${new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, day: '2-digit', month: '2-digit', year: 'numeric' }).format(date)} ${new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)}`;
const LONG = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
const dayName = (key: string) => LONG.format(new Date(`${key}T12:00:00Z`));
const money = (amount: bigint, currency: string) =>
  hasArabicName(currency) ? `${formatFigure(amount)} ${currencyName(currency)}` : `${formatFigure(amount)} ${currency}`;
const KIND: Record<string, string> = { USDT_RECEIVE: 'استلام منك', USDT_SALE: 'بيع لك', USDT_SEND: 'إرسال لك' };

/**
 * A customer's USDT statement on paper, and by the same route as the PDF they
 * are sent: their deals in the days chosen, what came in and went out, and the
 * price of each. Made for the customer: no teller's name, no office figure.
 */
export default async function UsdtStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requirePageAnyPermission('usdt.counter.use', 'usdt.withdrawal.use');
  const { id } = await params;
  const query = await searchParams;
  let statement;
  try {
    statement = await usdtStatement(id, query.from ?? '', query.to ?? '');
  } catch (error) {
    if (isAppError(error) && (error.code === 'NOT_FOUND' || error.code === 'PRECONDITION_FAILED')) notFound();
    throw error;
  }
  const company = (await settings.getString('company.name.ar').catch(() => '')).trim();
  const { customer, lines, totals } = statement;
  const cell = 'border border-black/25 px-2 py-1';

  return (
    <div dir="rtl" lang="ar" className="mx-auto max-w-[900px] p-6 text-black">
      {query.file !== '1' && <AutoPrint />}

      <header className="mb-4 flex items-center gap-4 border-b-2 border-[#0d2f74] pb-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- a fixed asset, on a page made to be printed. */}
        <img src={BRAND.logoSmall} alt="" width={52} height={52} className="size-13" />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold">{company}</p>
          <p className="text-base font-semibold text-[#0d2f74]">كشف حساب USDT</p>
        </div>
        <div className="text-end text-xs leading-5">
          <p>
            من {dayName(statement.from)} إلى {dayName(statement.to)}
          </p>
          <p dir="ltr">{when(new Date())}</p>
        </div>
      </header>

      <section className="mb-4 grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-md border border-black/20 p-3">
          <p className="text-xs text-black/60">العميل</p>
          <p className="font-bold">{customer.fullNameAr || customer.fullNameEn}</p>
          <p className="text-xs" dir="ltr">
            {customer.code}
          </p>
        </div>
        <div className="rounded-md border border-black/20 p-3">
          <p className="text-xs text-black/60">عدد الحركات</p>
          <p className="font-bold tabular-nums">{lines.length}</p>
        </div>
      </section>

      <section className="mb-5 grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-md bg-black/[0.04] p-3">
          <p className="mb-1 font-bold">استلمنا منك</p>
          <p className="tabular-nums" dir="ltr">
            {formatFigure(totals.coinsIn)} USDT
          </p>
          {totals.paidToThem.map((row) => (
            <p key={row.currency} className="text-xs text-black/70">
              دُفع لك: <span className="tabular-nums">{money(row.amount, row.currency)}</span>
            </p>
          ))}
        </div>
        <div className="rounded-md bg-black/[0.04] p-3">
          <p className="mb-1 font-bold">بعنا لك</p>
          <p className="tabular-nums" dir="ltr">
            {formatFigure(totals.coinsOut)} USDT
          </p>
          {totals.paidByThem.map((row) => (
            <p key={row.currency} className="text-xs text-black/70">
              دفعت: <span className="tabular-nums">{money(row.amount, row.currency)}</span>
            </p>
          ))}
        </div>
      </section>

      {lines.length === 0 ? (
        <p className="py-10 text-center text-sm">لا توجد حركات في هذه الفترة.</p>
      ) : (
        <table className="w-full border-collapse text-[11px]">
          <thead>
            <tr className="bg-[#0d2f74] text-white">
              {['#', 'التاريخ', 'الحركة', 'الرقم', 'USDT', 'سعر الوحدة', 'المبلغ', 'ملاحظة'].map((label) => (
                <th key={label} className="border border-black/40 px-2 py-1 text-start font-semibold">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={line.id} className={index % 2 ? 'bg-black/[0.03]' : undefined}>
                <td className={`${cell} tabular-nums`}>{index + 1}</td>
                <td className={`${cell} whitespace-nowrap tabular-nums`} dir="ltr">
                  {when(line.at)}
                </td>
                <td className={cell}>{KIND[line.type] ?? line.type}</td>
                <td className={`${cell} whitespace-nowrap font-mono`} dir="ltr">
                  {line.reference}
                </td>
                <td className={`${cell} whitespace-nowrap text-end tabular-nums`} dir="ltr">
                  {line.incoming ? '+' : '−'}
                  {formatFigure(line.coins)}
                </td>
                <td className={`${cell} whitespace-nowrap text-end tabular-nums`} dir="ltr">
                  {formatFigure(line.price)}
                </td>
                <td className={`${cell} whitespace-nowrap text-end tabular-nums`}>{money(line.money.amount, line.money.currency)}</td>
                <td className={cell}>{line.pending ? 'بانتظار التحويل' : line.channel ? `تحويل · ${line.channel}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <p className="mt-6 text-center text-[11px] text-black/60">
        هذا الكشف صادر من نظام {company || 'المكتب'} ويشمل الحركات المكتملة فقط. لأي استفسار تواصل معنا.
      </p>
      <p className="mt-2 text-center text-xs text-black/60 print:hidden">يُطبع تلقائياً، ويمكن حفظه PDF من نافذة الطباعة.</p>
    </div>
  );
}
