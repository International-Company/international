'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Lock } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { convert, parseMoney, toDecimalString } from '@/core/money/money';
import { Alert, Button, Skeleton } from '@/ui/primitives';
import { Dialog, useToast } from '@/ui/overlay';
import { Field, Input, Select } from '@/ui/form';

interface Facts {
  reference: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  rate: string;
  coinsFixed: boolean;
  refusal: string | null;
  currencies: { code: string; nameAr: string; nameEn: string; decimals: number }[];
  boardRate: string | null;
}

/** A scaled figure as the person types it: 4112, 3.13. */
const shown = (scaled: string | bigint, places = 2) =>
  toDecimalString(BigInt(scaled), places).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');

const typed = (value: string): bigint | null => {
  try {
    const parsed = parseMoney(value.replace(/,/g, '').trim() || 'x');
    return parsed > 0n ? parsed : null;
  } catch {
    return null;
  }
};

/**
 * A deal's amount and money put right, by the manager: the money it is paid
 * in, the price, and the coins when they were typed rather than arrived on the
 * chain. The old deal is reversed and a new one recorded, as one step.
 */
export function CorrectDeal({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
  const { t, ln } = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [facts, setFacts] = useState<Facts | null>(null);
  const [currency, setCurrency] = useState('');
  const [rate, setRate] = useState('');
  const [coins, setCoins] = useState('');
  const [busy, setBusy] = useState(false);

  const failure = (cause: unknown) =>
    toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));

  useEffect(() => {
    if (!open) return;
    setFacts(null);
    api
      .get<Facts>(`/api/manage/transactions/${id}/correct`)
      .then((read) => {
        setFacts(read);
        setCurrency(read.toCurrency);
        setRate(shown(read.rate, 6));
        setCoins(shown(read.fromAmount));
      })
      .catch((cause) => {
        failure(cause);
        onClose();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  /** Another money: its price from the board, to start from; the deal's own when it is the same again. */
  const pick = (code: string) => {
    setCurrency(code);
    if (!facts) return;
    if (code === facts.toCurrency) {
      setRate(shown(facts.rate, 6));
      return;
    }
    setRate('');
    api
      .get<Facts>(`/api/manage/transactions/${id}/correct?to=${code}`)
      .then((read) => setRate(read.boardRate ? shown(read.boardRate, 6) : ''))
      .catch(() => undefined);
  };

  const decimals = facts?.currencies.find((entry) => entry.code === currency)?.decimals ?? 2;
  const amount = typed(coins);
  const price = typed(rate);
  const paid = useMemo(() => (amount && price ? convert(amount, price, decimals) : null), [amount, price, decimals]);
  const unchanged =
    facts !== null && currency === facts.toCurrency && amount === BigInt(facts.fromAmount) && paid === BigInt(facts.toAmount);

  const save = async () => {
    if (!facts || !price) return;
    setBusy(true);
    try {
      const posted = await api.post<{ id: string; reference: string }>(`/api/manage/transactions/${id}/correct`, {
        toCurrency: currency,
        rate: rate.replace(/,/g, '').trim(),
        fromAmount: facts.coinsFixed ? null : coins.replace(/,/g, '').trim(),
      });
      toast.success('تم تصحيح الحركة', posted.reference);
      onClose();
      router.push(`/manage/transactions/${posted.id}`);
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="تصحيح المبلغ والعملة"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!facts || !paid || unchanged || Boolean(facts.refusal)}>
            تصحيح الحركة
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
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`المبلغ المستلم (${facts.fromCurrency})`} hint={facts.coinsFixed ? 'وصل على الشبكة، لا يُغيَّر' : undefined}>
              {(props) => (
                <div className="relative">
                  <Input {...props} dir="ltr" inputMode="decimal" value={coins} disabled={facts.coinsFixed} onChange={(event) => setCoins(event.target.value)} />
                  {facts.coinsFixed && <Lock className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-content-tertiary" />}
                </div>
              )}
            </Field>
            <Field label="عملة الصرف للزبون">
              {(props) => (
                <Select
                  {...props}
                  value={currency}
                  onChange={(event) => pick(event.target.value)}
                  options={facts.currencies.map((entry) => ({ value: entry.code, label: `${entry.code} — ${ln(entry, 'name')}` }))}
                />
              )}
            </Field>
            <Field label={`السعر (1 ${facts.fromCurrency} = ? ${currency})`} hint={currency === facts.toCurrency ? 'سعر الحركة نفسه' : 'من سعر اللوحة الآن — عدّله إن لزم'}>
              {(props) => <Input {...props} dir="ltr" inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} />}
            </Field>
            <Field label={`مبلغ الصرف (${currency})`} hint="يُحسب من المبلغ × السعر">
              {(props) => <Input {...props} dir="ltr" readOnly value={paid ? shown(paid) : '—'} className="font-semibold" />}
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 rounded-lg border border-border-subtle bg-surface-subtle px-3 py-3 text-sm" dir="ltr">
            <span className="text-content-secondary line-through">
              {shown(facts.fromAmount)} {facts.fromCurrency} → {shown(facts.toAmount)} {facts.toCurrency}
            </span>
            <ArrowLeft className="size-4 rotate-180 text-content-tertiary" />
            <span className="font-bold text-content">
              {amount ? shown(amount) : '—'} {facts.fromCurrency} → {paid ? shown(paid) : '—'} {currency}
            </span>
          </div>

          <ul className="list-disc space-y-1 ps-5 text-xs text-content-secondary">
            <li>تُعكس الحركة {facts.reference} وتُسجَّل بدلها حركة جديدة بالأرقام الصحيحة، باسم التلر نفسه وبنفس الزبون والحساب والبنك.</li>
            <li>تصل للمجموعة رسالة حذف القديمة ورسالة الجديدة، كما لو عكستها وسجّلتها يدوياً.</li>
            <li>يُسجَّل التصحيح في سجل التدقيق بالرقمين.</li>
          </ul>
        </div>
      )}
    </Dialog>
  );
}
