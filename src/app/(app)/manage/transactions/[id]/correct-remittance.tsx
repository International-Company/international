'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { parseMoney, toDecimalString } from '@/core/money/money';
import { Alert, Button, Skeleton } from '@/ui/primitives';
import { Dialog, useToast } from '@/ui/overlay';
import { Field, Input, Select } from '@/ui/form';
import { cn } from '@/ui/utils';

interface Facts {
  reference: string;
  type: string;
  received: boolean;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  pricePending: boolean;
  payout: { cash: string; bank: string; channel: string | null; account: string | null };
  channels: string[];
  /** Sent only: the currencies it may be put into. */
  currencies: { code: string; nameAr: string; nameEn: string }[];
  refusal: string | null;
}

type Way = 'CASH' | 'TRANSFER' | 'SPLIT';

const shown = (scaled: string | bigint) =>
  toDecimalString(BigInt(scaled), 2).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');

const typed = (value: string): bigint | null => {
  try {
    const parsed = parseMoney(value.replace(/,/g, '').trim() || 'x');
    return parsed > 0n ? parsed : null;
  } catch {
    return null;
  }
};

/**
 * A remittance's figures put right, by the manager: what was paid and what the
 * correspondent is owed for one sent; what was credited, what was paid out and
 * how for one received. The old deal is reversed and a new one recorded.
 */
export function CorrectRemittance({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
  const { t } = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [facts, setFacts] = useState<Facts | null>(null);
  const [from, setFrom] = useState('');
  /** Sent only: the currency the customer paid in — both sides of a sent one are in it. */
  const [currency, setCurrency] = useState('');
  const [to, setTo] = useState('');
  const [way, setWay] = useState<Way>('CASH');
  const [bank, setBank] = useState('');
  const [channel, setChannel] = useState('');
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);

  const failure = (cause: unknown) =>
    toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));

  useEffect(() => {
    if (!open) return;
    setFacts(null);
    api
      .get<Facts>(`/api/manage/transactions/${id}/correct-remittance`)
      .then((read) => {
        setFacts(read);
        setFrom(shown(read.fromAmount));
        setCurrency(read.fromCurrency);
        setTo(read.pricePending ? '' : shown(read.toAmount));
        const cash = BigInt(read.payout.cash);
        const sent = BigInt(read.payout.bank);
        setWay(sent > 0n && cash > 0n ? 'SPLIT' : sent > 0n ? 'TRANSFER' : 'CASH');
        setBank(sent > 0n ? shown(sent) : '');
        setChannel(read.payout.channel ?? read.channels[0] ?? '');
        setAccount(read.payout.account ?? '');
      })
      .catch((cause) => {
        failure(cause);
        onClose();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  const fromValue = typed(from);
  const toValue = typed(to);
  const bankValue = way === 'CASH' ? 0n : way === 'TRANSFER' ? toValue : typed(bank);
  const sent = facts && !facts.received;
  const margin = fromValue && toValue ? (sent ? fromValue - toValue : facts?.fromCurrency === facts?.toCurrency ? fromValue - toValue : null) : null;
  const ready =
    facts &&
    !facts.refusal &&
    fromValue &&
    (sent ? toValue || facts.pricePending : toValue) &&
    (!facts.received || way === 'CASH' || (channel && bankValue && (way !== 'SPLIT' || (toValue && bankValue < toValue))));

  const save = async () => {
    if (!facts || !ready) return;
    setBusy(true);
    try {
      const posted = await api.post<{ id: string; reference: string }>(`/api/manage/transactions/${id}/correct-remittance`, {
        fromAmount: from.replace(/,/g, '').trim(),
        toAmount: to.replace(/,/g, '').trim() || null,
        currency: facts.received || currency === facts.fromCurrency ? null : currency,
        payout: facts.received
          ? {
              bank: way === 'CASH' ? '0' : way === 'TRANSFER' ? to.replace(/,/g, '').trim() : bank.replace(/,/g, '').trim(),
              channel: way === 'CASH' ? null : channel,
              account: way === 'CASH' ? null : account.trim() || null,
            }
          : null,
      });
      toast.success('تم تصحيح الحوالة', posted.reference);
      onClose();
      router.push(`/manage/transactions/${posted.id}`);
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(false);
    }
  };

  const ways: { key: Way; label: string }[] = [
    { key: 'CASH', label: 'نقداً' },
    { key: 'TRANSFER', label: 'تحويل' },
    { key: 'SPLIT', label: 'الاثنان' },
  ];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="تصحيح الحوالة"
      description={facts ? `${facts.reference} · ${t(`transactions.type.${facts.type}` as never)}` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!ready}>
            تصحيح الحوالة
          </Button>
        </>
      }
    >
      {!facts ? (
        <Skeleton className="h-48" />
      ) : facts.refusal ? (
        <Alert tone="warning">{say(t, facts.refusal) || facts.refusal}</Alert>
      ) : (
        <div className="space-y-4">
          {sent && facts.currencies.length > 1 && (
            <Field
              label="العملة المستلمة من الزبون"
              hint={currency !== facts.fromCurrency ? `كانت ${facts.fromCurrency} — سعر الوكيل يصير بالعملة نفسها` : undefined}
            >
              {(props) => (
                <Select
                  {...props}
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                  options={facts.currencies.map((entry) => ({ value: entry.code, label: `${entry.nameAr} (${entry.code})` }))}
                />
              )}
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={sent ? `ما دفعه الزبون (${currency || facts.fromCurrency})` : `ما قيّده الوكيل لنا (${facts.fromCurrency})`}>
              {(props) => <Input {...props} dir="ltr" inputMode="decimal" value={from} onChange={(event) => setFrom(event.target.value)} />}
            </Field>
            <Field
              label={sent ? `سعر الوكيل — المستحق له (${currency || facts.toCurrency})` : `ما يُدفع للزبون (${facts.toCurrency})`}
              hint={sent && facts.pricePending ? 'اتركه فارغاً إن لم يُعرف السعر بعد' : undefined}
            >
              {(props) => <Input {...props} dir="ltr" inputMode="decimal" value={to} onChange={(event) => setTo(event.target.value)} />}
            </Field>
          </div>

          {margin !== null && (
            <p className={cn('text-sm', margin < 0n ? 'text-danger-text' : 'text-content-secondary')}>
              العمولة: <span dir="ltr" className="font-bold tabular-nums">{shown(margin)} {sent ? currency : facts.fromCurrency}</span>
            </p>
          )}

          {facts.received && (
            <div className="space-y-3 rounded-xl border border-border-subtle p-3">
              <p className="text-sm font-semibold text-content">طريقة الدفع للزبون</p>
              <div className="inline-flex rounded-xl bg-surface-sunken p-1" role="tablist">
                {ways.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    role="tab"
                    aria-selected={way === option.key}
                    onClick={() => setWay(option.key)}
                    className={cn(
                      'h-8 rounded-lg px-4 text-sm font-semibold transition-all',
                      way === option.key ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              {way !== 'CASH' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="البنك أو المحفظة">
                    {(props) => (
                      <Select
                        {...props}
                        value={channel}
                        onChange={(event) => setChannel(event.target.value)}
                        options={[...new Set([...(facts.payout.channel ? [facts.payout.channel] : []), ...facts.channels])].map((value) => ({ value, label: value }))}
                      />
                    )}
                  </Field>
                  <Field label="رقم الحساب أو المحفظة">
                    {(props) => <Input {...props} dir="ltr" value={account} onChange={(event) => setAccount(event.target.value)} />}
                  </Field>
                  {way === 'SPLIT' && (
                    <Field label={`الجزء المحوَّل (${facts.toCurrency})`} hint={toValue && typed(bank) ? `والباقي نقداً: ${shown(toValue - (typed(bank) ?? 0n))}` : 'والباقي نقداً'} className="sm:col-span-2">
                      {(props) => <Input {...props} dir="ltr" inputMode="decimal" value={bank} onChange={(event) => setBank(event.target.value)} />}
                    </Field>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3 rounded-lg border border-border-subtle bg-surface-subtle px-3 py-3 text-sm" dir="ltr">
            <span className="text-content-secondary line-through">
              {shown(facts.fromAmount)} {facts.fromCurrency} → {facts.pricePending ? '?' : shown(facts.toAmount)} {facts.toCurrency}
            </span>
            <ArrowLeft className="size-4 rotate-180 text-content-tertiary" />
            <span className="font-bold text-content">
              {fromValue ? shown(fromValue) : '—'} {sent ? currency : facts.fromCurrency} → {toValue ? shown(toValue) : '?'} {sent ? currency : facts.toCurrency}
            </span>
          </div>

          <ul className="list-disc space-y-1 ps-5 text-xs text-content-secondary">
            <li>تُعكس الحوالة {facts.reference} وتُسجَّل بدلها حوالة جديدة بالأرقام الصحيحة، باسم التلر نفسه وبنفس الزبون والمستفيد.</li>
            <li>تُنسخ صورها (الدفع، المستفيد، الإشعار) إلى الجديدة وتبقى على القديمة، والإشعار الذي جاءت منه يتبع الجديدة.</li>
            <li>تصل للمجموعة رسالة حذف القديمة ورسالة الجديدة، كما لو عكستها وسجّلتها يدوياً.</li>
            <li>لا تُصحَّح بعد إرسال تحويلها أو جزء منه.</li>
          </ul>
        </div>
      )}
    </Dialog>
  );
}
