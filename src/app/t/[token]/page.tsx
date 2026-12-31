import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { trackedDeal, type StepState } from '@/modules/usdt/tracking.service';
import { formatFigure } from '@/modules/whatsapp/report-command';
import { currencyName, hasArabicName } from '@/modules/whatsapp/currency-name';
import { networkLabel } from '@/lib/network-label';
import { BRAND } from '@/app/_shell/brand';
import { KeepFresh } from './refresh';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'متابعة الحركة',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0d2f74' };

const ZONE = 'Asia/Hebron';
const clock = (date: Date) => {
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
  return `${day} · ${time}`;
};

const moneyText = (amount: bigint, currency: string) =>
  hasArabicName(currency) ? `${formatFigure(amount)} ${currencyName(currency)}` : `${formatFigure(amount)} ${currency}`;

const DOT: Record<StepState, string> = {
  done: 'bg-emerald-600 text-white',
  current: 'bg-amber-500 text-white animate-pulse',
  waiting: 'bg-slate-200 text-slate-400',
  failed: 'bg-rose-600 text-white',
};

/**
 * A USDT deal as its customer follows it, from the link they were sent: no
 * sign-in, nothing of the office but its name — where the deal stands, what
 * they sent and what they get. A link unknown, or the links switched off, is
 * a page that does not exist.
 */
export default async function TrackPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const view = await trackedDeal(token);
  if (!view) notFound();

  const receive = view.kind === 'RECEIVE';
  const status = view.reversed ? 'أُلغيت' : view.done ? 'مكتملة' : 'قيد التنفيذ';
  const statusTone = view.reversed ? 'bg-rose-100 text-rose-700' : view.done ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800';

  return (
    <main dir="rtl" lang="ar" className="min-h-dvh bg-slate-100 px-4 py-6 font-sans text-slate-900">
      {!view.done && !view.reversed && <KeepFresh seconds={20} />}
      <div className="mx-auto w-full max-w-md space-y-4">
        <header className="flex items-center gap-3 rounded-2xl bg-gradient-to-l from-[#1d4ed8] to-[#0d2f74] p-4 text-white shadow">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={BRAND.logoSmall} alt="" className="size-12 rounded-xl bg-white p-1" />
          <div className="min-w-0">
            <p className="text-base font-bold leading-snug">{view.office || 'متابعة الحركة'}</p>
            <p className="text-sm text-blue-100">متابعة حركة USDT</p>
          </div>
        </header>

        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-slate-500">{receive ? 'استلام USDT منك' : 'إرسال USDT إليك'}</span>
            <span className={`rounded-full px-3 py-1 text-xs font-bold ${statusTone}`}>{status}</span>
          </div>
          <p className="mt-3 text-center text-4xl font-bold tabular-nums" dir="ltr">
            {formatFigure(view.coins.amount)} <span className="text-2xl text-slate-500">{view.coins.token}</span>
          </p>
          {view.network && (
            <p className="mt-2 text-center">
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600" dir="ltr">
                {networkLabel(view.network)}
              </span>
            </p>
          )}
          <div className="mt-4 flex items-center justify-between rounded-xl bg-emerald-50 px-4 py-3">
            <span className="text-sm font-semibold text-emerald-800">{receive ? 'المبلغ المستحق لك' : 'المبلغ المدفوع'}</span>
            <span className="text-lg font-bold text-emerald-800 tabular-nums">{moneyText(view.money.amount, view.money.currency)}</span>
          </div>
        </section>

        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-sm font-bold text-slate-700">حالة الحركة</h2>
          <ol className="space-y-0">
            {view.steps.map((step, index) => (
              <li key={index} className="relative flex gap-3 pb-5 last:pb-0">
                {index < view.steps.length - 1 && (
                  <span
                    aria-hidden
                    className={`absolute top-7 bottom-0 start-[13px] w-0.5 ${step.state === 'done' ? 'bg-emerald-300' : 'bg-slate-200'}`}
                  />
                )}
                <span className={`relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${DOT[step.state]}`}>
                  {step.state === 'done' ? '✓' : step.state === 'failed' ? '✕' : index + 1}
                </span>
                <div className="min-w-0 pt-0.5">
                  <p className={`text-sm font-semibold ${step.state === 'waiting' ? 'text-slate-400' : 'text-slate-900'}`}>{step.label}</p>
                  {step.detail && <p className="mt-0.5 text-xs text-slate-500">{step.detail}</p>}
                  {step.at && (
                    <p className="mt-0.5 text-xs text-slate-400 tabular-nums" dir="ltr">
                      {clock(step.at)}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>

        {view.explorer && (
          <a
            href={view.explorer.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block rounded-2xl bg-white p-4 text-center text-sm font-semibold text-blue-700 shadow-sm"
          >
            عرض التحويل على {view.explorer.name ?? 'الشبكة'}
          </a>
        )}

        <p className="text-center text-xs text-slate-400">
          {view.done || view.reversed ? (
            <>
              سُجّلت <span dir="ltr">{clock(view.createdAt)}</span>
            </>
          ) : (
            'تتحدّث هذه الصفحة تلقائياً'
          )}
        </p>
      </div>
    </main>
  );
}
