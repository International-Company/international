'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, History, Loader2, NotebookPen, Printer, RotateCcw } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { normalizeDigits } from '@/core/money/money';
import { api, ApiError, queryString } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button } from '@/ui/primitives';
import { ShareButton } from '@/ui/share';
import { AutoPrintToggle, printAfterRecording } from '@/ui/auto-print';
import { useToast } from '@/ui/overlay';
import { Field, Input, Textarea } from '@/ui/form';
import { PhotoField } from '@/ui/photo-field';
import {
  PERCENT_CURRENCY,
  percentCoins,
  percentTotal,
  saleCoins,
  validPercent,
} from '@/modules/usdt/sale-sums';
import { intakeShares } from '@/modules/exchange/intake-split';
import { cn } from '@/ui/utils';

/**
 * بيع USDT — تسجيل فقط.
 *
 * The teller has sold coins and sent them himself; this puts the sale on the
 * record. How many coins, at what price, paid how, and to whom — the total
 * follows from the first two, shown large, and the server works it out again
 * before anything is posted. No address, no wallet, no send.
 */

interface Currency {
  code: string;
  decimals: number;
}

type Mode = 'CASH' | 'BROKER' | 'SPLIT';

interface RecentSale {
  id: string;
  reference: string;
  status: string;
  fromCurrency: string;
  fromAmount: string;
  toAmount: string;
  createdAt: string;
  counterpartyName: string | null;
}

const USDT_DECIMALS = 2;

export function SaleView({
  currencies,
  transferChannels,
  permissions,
}: {
  currencies: Currency[];
  transferChannels: string[];
  permissions: string[];
}) {
  const { t } = useLocale();
  const router = useRouter();
  const toast = useToast();

  /*
   * Either figure can be typed, and the other follows from the price. The teller
   * usually knows what landed on the wallet; the coins are kept open for the sale
   * agreed the other way round.
   */
  const [typed, setTyped] = useState<'RECEIVED' | 'COINS'>('RECEIVED');
  const [received, setReceived] = useState('');
  const [usdt, setUsdt] = useState('');
  const [currency, setCurrency] = useState(currencies[0]?.code ?? 'ILS');
  const [price, setPrice] = useState('');
  // Dollars are sold by the percentage the office keeps, not by a price.
  const [percent, setPercent] = useState('');
  const [mode, setMode] = useState<Mode>('CASH');
  const [account, setAccount] = useState(transferChannels[0] ?? '');
  /** Paid both ways: the part that came by transfer. The notes are the rest. */
  const [bankPart, setBankPart] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  /** The customer's transfer to the office, shrunk and ready to send. */
  const [transferPhoto, setTransferPhoto] = useState<string | null>(null);
  const [addressPhoto, setAddressPhoto] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  /** Paid in a second currency too: its own amount, its own price, its own way of paying. */
  const [second, setSecond] = useState<SecondPart | null>(null);
  const [posting, setPosting] = useState(false);
  const [done, setDone] = useState<{ id: string; reference: string } | null>(null);
  const [recent, setRecent] = useState<RecentSale[]>([]);
  const usdtRef = useRef<HTMLInputElement>(null);

  const loadRecent = useCallback(async () => {
    try {
      setRecent(
        await api.get<RecentSale[]>(
          `/api/manage/transactions${queryString({ recent: true, type: 'USDT_SALE', pageSize: 5 })}`,
        ),
      );
    } catch {
      setRecent([]);
    }
  }, []);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  const decimals = currencies.find((entry) => entry.code === currency)?.decimals ?? 2;

  // The total, by the same arithmetic the server uses.
  const byPercent = currency === PERCENT_CURRENCY;
  const perCoin = scaleAmount(price);
  const share = percent.trim() ? scaleAmount(percent) : -1n;
  const step = 10n ** BigInt(Math.max(0, 8 - decimals));
  const total =
    typed === 'RECEIVED'
      ? (scaleAmount(received) / step) * step
      : byPercent
        ? percentTotal(scaleAmount(usdt), share, decimals)
        : totalOf(scaleAmount(usdt), perCoin, decimals);
  const coins =
    typed !== 'RECEIVED'
      ? scaleAmount(usdt)
      : byPercent
        ? percentCoins(total, share)
        : saleCoins(total, perCoin);

  // Both ways: only the transfer is typed, the cash is whatever is left of the total.
  const bankShare = (scaleAmount(bankPart) / step) * step;
  const split = mode === 'SPLIT' && total > 0n ? intakeShares(total, bankShare) : null;
  const bankTooBig = mode === 'SPLIT' && total > 0n && bankShare >= total;
  const viaBank = mode !== 'CASH';

  // The second currency, worked out the same way; the coins are the two together.
  const secondCalc = second ? partSums(second, currencies) : null;
  const allCoins = coins + (secondCalc?.coins ?? 0n);
  const secondViaBank = second !== null && second.mode !== 'CASH';

  const blocked =
    coins <= 0n ||
    (mode === 'SPLIT' && !split) ||
    (byPercent ? !validPercent(share) : perCoin <= 0n) ||
    total <= 0n ||
    (viaBank && (!account || !name.trim() || !phone.trim())) ||
    (second !== null &&
      (secondCalc!.blocked ||
        second.currency === currency ||
        typed !== 'RECEIVED' ||
        (secondViaBank && (!second.account || !name.trim() || !phone.trim()))));

  /*
   * What still keeps the sale from being recorded, said under the button —
   * a button that will not press, with no word why, leaves the teller guessing.
   */
  const needsCustomer = viaBank || secondViaBank;
  const missing: string[] = [];
  if (total <= 0n && coins <= 0n) missing.push(second ? 'اكتب ما استلمته من العملة الأولى' : 'اكتب المبلغ المستلم أو كمية USDT');
  if (byPercent ? !validPercent(share) : perCoin <= 0n) missing.push(byPercent ? 'اكتب النسبة للعملة الأولى' : 'اكتب سعر USDT للعملة الأولى');
  if (mode === 'SPLIT' && total > 0n && !split) missing.push('مبلغ التحويل في «مزدوج» يجب أن يكون أقل من المجموع (العملة الأولى)');
  if (second && secondCalc) {
    if (secondCalc.total <= 0n) missing.push('اكتب ما استلمته من العملة الثانية');
    if (secondCalc.byPercent ? !validPercent(second.percent.trim() ? scaleAmount(second.percent) : -1n) : scaleAmount(second.price) <= 0n) {
      missing.push(secondCalc.byPercent ? 'اكتب النسبة للعملة الثانية' : 'اكتب سعر USDT للعملة الثانية');
    }
    if (second.mode === 'SPLIT' && secondCalc.total > 0n && !secondCalc.split) missing.push('مبلغ التحويل في «مزدوج» يجب أن يكون أقل من المجموع (العملة الثانية)');
    if (second.currency === currency) missing.push('العملتان يجب أن تكونا مختلفتين');
  }
  if ((viaBank && !account) || (secondViaBank && !second?.account)) missing.push('اختر الحساب الذي دفع إليه الزبون');
  if (needsCustomer && (!name.trim() || !phone.trim())) missing.push('اسم العميل ورقم الهاتف مطلوبان عند الدفع بالبنك');
  if (blocked && missing.length === 0) missing.push('تحقق من المبالغ والأسعار: الكمية الناتجة صفر');

  const clear = () => {
    setTyped('RECEIVED');
    setReceived('');
    setUsdt('');
    setPrice('');
    setPercent('');
    setMode('CASH');
    setBankPart('');
    setName('');
    setPhone('');
    setNotes('');
    setTransferPhoto(null);
    setAddressPhoto(null);
    setAddress('');
    setSecond(null);
  };

  const reset = () => {
    clear();
    setDone(null);
    usdtRef.current?.focus();
  };

  const submit = async () => {
    if (blocked) return;
    setPosting(true);
    try {
      const result = await api.post<{ id: string; reference: string; parts?: { id: string; reference: string }[] }>('/api/usdt/sales', {
        currency,
        usdt: typed === 'COINS' ? usdt.trim() : null,
        received: typed === 'RECEIVED' ? received.trim() : null,
        price: byPercent ? null : price.trim(),
        percent: byPercent ? percent.trim() : null,
        mode,
        intakeChannel: viaBank ? account : null,
        intakeTransfer: mode === 'SPLIT' ? bankPart.trim() : null,
        counterpartyName: name.trim() || null,
        counterpartyPhone: phone.trim() || null,
        notes: notes.trim() || null,
        transferPhoto,
        addressPhoto,
        address: address.trim() || null,
        second: second
          ? {
              currency: second.currency,
              received: second.received.trim(),
              price: second.currency === PERCENT_CURRENCY ? null : second.price.trim(),
              percent: second.currency === PERCENT_CURRENCY ? second.percent.trim() : null,
              mode: second.mode,
              intakeChannel: second.mode !== 'CASH' ? second.account : null,
              intakeTransfer: second.mode === 'SPLIT' ? second.bankPart.trim() : null,
              transferPhoto: second.photo,
            }
          : null,
      });
      toast.success(
        t('usdtSale.recorded'),
        result.parts ? result.parts.map((part) => part.reference).join(' + ') : result.reference,
      );
      printAfterRecording(result.id, permissions);
      setDone(result);
      clear();
      router.refresh();
      void loadRecent();
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError
          ? say(t, cause.messageKey, cause.params) || cause.message
          : t('errors.generic'),
      );
    } finally {
      setPosting(false);
    }
  };

  const print = (id: string) => window.open(`/print/receipt/${id}`, '_blank');
  const canPrint = permissions.includes('exchange.receipt.print');

  const bigInput =
    'min-w-0 flex-1 bg-transparent text-end text-3xl font-semibold tabular-nums tracking-tight text-content outline-none placeholder:text-content-tertiary sm:text-4xl';

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="mx-auto w-full max-w-xl space-y-4"
    >
      <p className="flex items-start gap-2 rounded-2xl bg-warning-subtle px-4 py-3 text-sm text-content-secondary ring-1 ring-warning/30">
        <NotebookPen className="mt-0.5 size-4 shrink-0 text-warning-text" />
        {t('usdtSale.hint')}
      </p>

      {/* ============ How they paid ============ */}
      <div className="rounded-2xl bg-surface p-3 ring-1 ring-border-subtle">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-content-secondary">{t('withdraw.paidBy')}</span>
          <div className="flex gap-1 rounded-full bg-surface-sunken p-1">
            {(['CASH', 'BROKER', 'SPLIT'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => {
                  setMode(option);
                  setDone(null);
                }}
                aria-pressed={mode === option}
                className={cn(
                  'h-9 rounded-full px-4 text-sm font-medium transition-colors',
                  mode === option
                    ? 'bg-surface text-content shadow-[var(--shadow-sm)]'
                    : 'text-content-tertiary hover:text-content-secondary',
                )}
              >
                {option === 'CASH'
                  ? t('machine.payoutCash')
                  : option === 'BROKER'
                    ? t('machine.payoutBank')
                    : t('machine.intakeSplit')}
              </button>
            ))}
          </div>
        </div>

        {viaBank && (
          <label className="mt-3 block">
            <span className="text-xs text-content-tertiary">{t('withdraw.paidInto')}</span>
            <select
              value={account}
              onChange={(event) => setAccount(event.target.value)}
              className="mt-1 h-12 w-full rounded-xl bg-surface-sunken px-3 text-base font-medium text-content outline-none ring-1 ring-transparent focus:ring-primary"
            >
              {transferChannels.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </select>
          </label>
        )}

        {/*
          Both halves in the money the customer paid, the way they say it: "five
          hundred into your account and the rest in cash". Only the transfer is
          typed; the cash is the rest of the total, shown beside it.
        */}
        {mode === 'SPLIT' && (
          <>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs text-content-tertiary">
                  {t('machine.intakeBankLeg')} ({currency})
                </span>
                <input
                  type="text"
                  dir="ltr"
                  inputMode="decimal"
                  autoComplete="off"
                  data-zoom-safe=""
                  value={bankPart}
                  placeholder={(0).toFixed(decimals)}
                  onChange={(event) => {
                    setDone(null);
                    setBankPart(sanitiseAmount(event.target.value, decimals));
                  }}
                  className={cn(
                    'mt-1 h-12 w-full rounded-xl bg-surface-sunken px-3 text-end text-xl font-semibold tabular-nums text-content outline-none ring-1 ring-transparent focus:ring-primary',
                    bankTooBig && 'ring-danger',
                  )}
                />
              </label>
              <div className="block">
                <span className="text-xs text-content-tertiary">
                  {t('machine.intakeCashLeg')} ({currency})
                </span>
                <p className="mt-1 flex h-12 items-center justify-end rounded-xl bg-surface-sunken px-3 text-xl font-semibold tabular-nums text-content-secondary ltr-content">
                  {formatScaled((split?.cash ?? (bankTooBig ? 0n : total)).toString(), decimals)}
                </p>
              </div>
            </div>
            <p className="mt-2 text-xs text-content-tertiary">{t('usdtSale.splitHint')}</p>
            {bankTooBig && (
              <p className="mt-1 text-xs text-danger-text">{t('machine.intakeSplitTooBig')}</p>
            )}
          </>
        )}
      </div>

      {/* ============ What came in, the price, the coins it buys ============ */}
      <section className="space-y-2 rounded-3xl bg-surface p-2 shadow-[var(--shadow-lg)] ring-1 ring-border-subtle">
        <div className="rounded-[1.35rem] bg-surface-sunken px-5 py-5">
          <span className="text-xs font-medium text-content-secondary">
            {mode === 'BROKER'
              ? t('usdtSale.receivedWallet')
              : mode === 'SPLIT'
                ? t('usdtSale.receivedTotal')
                : t('usdtSale.receivedCash')}
          </span>
          <div className="mt-3 flex items-center gap-3">
            <select
              value={currency}
              onChange={(event) => {
                setCurrency(event.target.value);
                setDone(null);
              }}
              aria-label={t('withdraw.currency')}
              className="h-10 shrink-0 rounded-full bg-surface px-3 text-sm font-semibold text-content shadow-[var(--shadow-sm)] ring-1 ring-border-subtle outline-none focus:ring-primary"
            >
              {currencies.map((entry) => (
                <option key={entry.code} value={entry.code}>
                  {entry.code}
                </option>
              ))}
            </select>
            <input
              ref={usdtRef}
              type="text"
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              data-zoom-safe=""
              aria-label={
                mode === 'BROKER'
                  ? t('usdtSale.receivedWallet')
                  : mode === 'SPLIT'
                    ? t('usdtSale.receivedTotal')
                    : t('usdtSale.receivedCash')
              }
              value={typed === 'RECEIVED' ? received : plain(total, decimals)}
              placeholder="0.00"
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                setDone(null);
                setTyped('RECEIVED');
                setReceived(sanitiseAmount(event.target.value, decimals));
              }}
              className={bigInput}
            />
          </div>
        </div>

        {byPercent ? (
          <div className="rounded-[1.35rem] bg-surface-sunken px-5 py-4">
            <span className="text-xs font-medium text-content-secondary">
              {t('usdtSale.percent')}
            </span>
            <div className="mt-2 flex items-center gap-2" dir="ltr">
              <input
                type="text"
                dir="ltr"
                inputMode="decimal"
                autoComplete="off"
                data-zoom-safe=""
                aria-label={t('usdtSale.percent')}
                value={percent}
                placeholder="0"
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => {
                  setDone(null);
                  setPercent(sanitiseAmount(event.target.value, 2));
                }}
                className="block w-full bg-transparent text-end text-2xl font-semibold tabular-nums text-content outline-none placeholder:text-content-tertiary"
              />
              <span className="text-2xl font-semibold text-content-secondary">%</span>
            </div>
          </div>
        ) : (
          <div className="rounded-[1.35rem] bg-surface-sunken px-5 py-4">
            <span className="text-xs font-medium text-content-secondary">
              {t('usdtSale.price')}
            </span>
            <input
              type="text"
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              data-zoom-safe=""
              aria-label={t('usdtSale.price')}
              value={price}
              placeholder="0.0000"
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                setDone(null);
                setPrice(sanitiseAmount(event.target.value, 6));
              }}
              className="mt-2 block w-full bg-transparent text-end text-2xl font-semibold tabular-nums text-content outline-none placeholder:text-content-tertiary"
            />
          </div>
        )}

        <div className="rounded-[1.35rem] bg-primary-subtle px-5 py-6">
          <span className="text-xs font-medium text-content-secondary">
            {second ? 'مجموع USDT من العملتين' : t('usdtSale.deposit')}
          </span>
          <div className="mt-3 flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-white">
              ₮
            </span>
            <input
              type="text"
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              data-zoom-safe=""
              aria-label={t('usdtSale.deposit')}
              value={second ? plain(allCoins, USDT_DECIMALS) : typed === 'COINS' ? usdt : plain(coins, USDT_DECIMALS)}
              readOnly={second !== null}
              placeholder="0.00"
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                setDone(null);
                setTyped('COINS');
                setUsdt(sanitiseAmount(event.target.value, USDT_DECIMALS));
              }}
              className="min-w-0 flex-1 bg-transparent text-end text-4xl font-bold tabular-nums tracking-tight text-primary-text outline-none placeholder:text-primary-text/40 sm:text-5xl"
            />
          </div>
        </div>
      </section>

      {/* ============ A second currency, paid together with the first ============ */}
      {second ? (
        <SecondPayment
          part={second}
          firstCurrency={currency}
          firstCoins={coins}
          currencies={currencies}
          transferChannels={transferChannels}
          sums={secondCalc!}
          onChange={(next) => {
            setDone(null);
            setSecond(next);
          }}
          onRemove={() => setSecond(null)}
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            setDone(null);
            setTyped('RECEIVED');
            const other = currencies.find((entry) => entry.code !== currency)?.code ?? currency;
            setSecond({ currency: other, received: '', price: '', percent: '', mode: 'CASH', account: transferChannels[0] ?? '', bankPart: '', photo: null });
          }}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border-base text-sm font-semibold text-content-secondary transition-colors hover:border-primary hover:text-primary-text"
        >
          + إضافة عملة ثانية يدفعها الزبون مع الأولى
        </button>
      )}

      {/* ============ Who bought ============ */}
      <section className="space-y-3 rounded-2xl bg-surface p-4 ring-1 ring-border-subtle">
        <h3 className="text-sm font-semibold text-content">{t('usdtSale.customerSection')}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('usdtSale.customerName')} required={needsCustomer}>
            {(props) => (
              <Input {...props} value={name} onChange={(event) => setName(event.target.value)} />
            )}
          </Field>
          <Field label={t('usdtSale.phone')} required={needsCustomer}>
            {(props) => (
              <Input
                {...props}
                dir="ltr"
                inputMode="tel"
                value={phone}
                onChange={(event) => setPhone(normalizeDigits(event.target.value))}
              />
            )}
          </Field>
        </div>
        <Field label={t('usdtSale.notes')} hint={t('usdtSale.notesHint')}>
          {(props) => (
            <Input {...props} value={notes} onChange={(event) => setNotes(event.target.value)} />
          )}
        </Field>
      </section>

      {/* ============ Where the coins go, and the customer's transfer ============ */}
      <section className="space-y-3 rounded-2xl bg-surface p-4 ring-1 ring-border-subtle">
        <h3 className="text-sm font-semibold text-content">{t('usdtSale.addressSection')}</h3>
        <Field label={t('usdtSale.addressText')} hint={t('usdtSale.addressTextHint')}>
          {(props) => (
            <Textarea
              {...props}
              rows={2}
              dir="ltr"
              maxLength={300}
              spellCheck={false}
              autoComplete="off"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
          )}
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <PhotoField
            label={t('usdtSale.transferPhoto')}
            attach={t('usdtSale.transferPhotoAttach')}
            value={transferPhoto}
            onChange={setTransferPhoto}
          />
          <PhotoField
            label={t('usdtSale.addressPhoto')}
            attach={t('usdtSale.addressPhotoAttach')}
            value={addressPhoto}
            onChange={setAddressPhoto}
          />
        </div>
      </section>

      {done && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-success-subtle px-4 py-3 ring-1 ring-success-border">
          <span className="flex items-center gap-2 text-sm text-content">
            <span className="flex size-6 items-center justify-center rounded-full bg-success">
              <Check className="size-4 text-white" />
            </span>
            {t('usdtSale.recorded')}
            <span className="font-mono ltr-content">{done.reference}</span>
          </span>
          {canPrint && (
            <span className="flex items-center gap-1">
              <Button size="sm" variant="ghost" icon={<Printer />} onClick={() => print(done.id)}>
                {t('transactions.printReceipt')}
              </Button>
              <AutoPrintToggle />
              <ShareButton transactionId={done.id} />
            </span>
          )}
        </div>
      )}

      <button
        type="submit"
        disabled={blocked || posting}
        className={cn(
          'flex h-14 w-full items-center justify-center gap-2 rounded-2xl',
          'bg-primary text-base font-semibold text-white',
          'shadow-[var(--shadow-md)] transition-all duration-150',
          'hover:bg-primary-hover active:scale-[0.98]',
          'disabled:opacity-40 disabled:shadow-none disabled:active:scale-100',
        )}
      >
        {posting ? <Loader2 className="size-5 animate-spin" /> : <Check className="size-5" />}
        {t('usdtSale.record')}
      </button>
      {blocked && !posting && missing.length > 0 && (total > 0n || coins > 0n || second !== null || name.trim() !== '') && (
        <ul className="-mt-2 space-y-0.5 text-center text-xs text-warning-text">
          {missing.map((reason) => (
            <li key={reason}>• {reason}</li>
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={reset}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm text-content-tertiary transition-colors hover:bg-surface-sunken hover:text-content-secondary"
      >
        <RotateCcw className="size-4" />
        {t('machine.clear')}
      </button>

      {recent.length > 0 && (
        <section className="overflow-hidden rounded-2xl bg-surface ring-1 ring-border-subtle">
          <header className="flex items-center gap-2 border-b border-border-subtle px-4 py-3">
            <History className="size-4 text-primary-text" />
            <h3 className="text-sm font-semibold text-content">{t('usdtSale.recent')}</h3>
          </header>
          <ul className="divide-y divide-border-subtle">
            {recent.map((row) => {
              const gone = row.status === 'REVERSED';
              return (
                <li
                  key={row.id}
                  className={cn(
                    'flex items-center justify-between gap-3 px-4 py-2.5',
                    gone && 'bg-danger-subtle/20',
                  )}
                >
                  <div className="min-w-0">
                    <p
                      className={cn(
                        'ltr-content flex flex-wrap items-baseline gap-x-1.5 text-sm font-medium tabular-nums',
                        gone
                          ? 'text-content-tertiary line-through decoration-danger/60'
                          : 'text-content',
                      )}
                    >
                      <span>
                        {formatScaled(row.toAmount, USDT_DECIMALS)}{' '}
                        <span className="text-xs text-content-secondary">USDT</span>
                      </span>
                      <span className="text-content-tertiary">←</span>
                      <span>
                        {formatScaled(row.fromAmount, 2)}{' '}
                        <span className="text-xs text-content-secondary">{row.fromCurrency}</span>
                      </span>
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-content-tertiary">
                      <span className="tabular-nums ltr-content">
                        {new Date(row.createdAt).toLocaleTimeString('en-GB', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <span className="font-mono ltr-content">{row.reference}</span>
                      {row.counterpartyName && <span>{row.counterpartyName}</span>}
                      {gone && (
                        <span className="rounded bg-danger-subtle px-1.5 py-px font-medium text-danger-text">
                          {t('machine.deletedBadge')}
                        </span>
                      )}
                    </p>
                  </div>
                  {canPrint && (
                    <span className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => print(row.id)}
                        title={t('transactions.printReceipt')}
                        aria-label={t('transactions.printReceipt')}
                        className="flex size-10 items-center justify-center rounded-full text-content-tertiary transition-colors hover:bg-surface-sunken hover:text-content sm:size-8"
                      >
                        <Printer className="size-4" />
                      </button>
                      <ShareButton transactionId={row.id} compact />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </form>
  );
}

/** The coins at the price, rounded half-up to the currency — as the server does. */
function totalOf(coins: bigint, price: bigint, decimals: number): bigint {
  if (coins <= 0n || price <= 0n) return 0n;
  const half = (value: bigint, by: bigint) => (value + by / 2n) / by;
  const exact = half(coins * price, 100000000n);
  const step = 10n ** BigInt(Math.max(0, 8 - decimals));
  return half(exact, step) * step;
}

/** Keeps only what an amount can be, at the given precision. */
function sanitiseAmount(raw: string, limit: number): string {
  const cleaned = normalizeDigits(raw)
    .replace(/[,٫٬]/g, '.')
    .replace(/[^\d.]/g, '');
  const [whole = '', ...rest] = cleaned.split('.');
  const fraction = rest.join('').slice(0, limit);
  const next = rest.length > 0 && limit > 0 ? `${whole}.${fraction}` : whole;
  return next.replace(/^0+(?=\d)/, '');
}

/** A typed decimal as the 1e8-scaled integer the rest of the system uses. */
function scaleAmount(text: string): bigint {
  const [whole = '', fraction = ''] = text.trim().split('.');
  const digits =
    (whole.replace(/\D/g, '') || '0') + fraction.replace(/\D/g, '').padEnd(8, '0').slice(0, 8);
  try {
    return BigInt(digits);
  } catch {
    return 0n;
  }
}

/** A scaled amount as plain digits for a field: 1020, or 270.27. Nothing for zero. */
function plain(scaled: bigint, decimals: number): string {
  if (scaled <= 0n) return '';
  const text = formatScaled(scaled.toString(), decimals).replace(/,/g, '');
  return decimals > 0 ? text.replace(/\.?0+$/, '') : text;
}

/** Renders a 1e8-scaled string at a given precision. */
function formatScaled(scaled: string, decimals: number): string {
  const value = BigInt(scaled || '0');
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(9, '0');
  const whole = digits.slice(0, -8);
  const fraction = digits.slice(-8).slice(0, decimals);
  const grouped = Number(whole).toLocaleString('en-US');
  const text = decimals > 0 ? `${grouped}.${fraction}` : grouped;
  return negative ? `-${text}` : text;
}

interface SecondPart {
  currency: string;
  received: string;
  price: string;
  percent: string;
  mode: Mode;
  account: string;
  bankPart: string;
  photo: string | null;
}

/** A second currency's figures, by the same arithmetic as the first. */
function partSums(part: SecondPart, currencies: Currency[]) {
  const decimals = currencies.find((entry) => entry.code === part.currency)?.decimals ?? 2;
  const byPercent = part.currency === PERCENT_CURRENCY;
  const perCoin = scaleAmount(part.price);
  const share = part.percent.trim() ? scaleAmount(part.percent) : -1n;
  const step = 10n ** BigInt(Math.max(0, 8 - decimals));
  const total = (scaleAmount(part.received) / step) * step;
  const coins = byPercent ? percentCoins(total, share) : saleCoins(total, perCoin);
  const bankShare = (scaleAmount(part.bankPart) / step) * step;
  const split = part.mode === 'SPLIT' && total > 0n ? intakeShares(total, bankShare) : null;
  const bankTooBig = part.mode === 'SPLIT' && total > 0n && bankShare >= total;
  const blocked = coins <= 0n || total <= 0n || (byPercent ? !validPercent(share) : perCoin <= 0n) || (part.mode === 'SPLIT' && !split);
  return { decimals, byPercent, total, coins, split, bankTooBig, blocked };
}

/**
 * The second currency the customer paid in, with the first: what came in of
 * it, its own price (or the percentage, for dollars), and how it was paid. It
 * is recorded as a sale of its own, beside the first, each naming the other.
 */
function SecondPayment({
  part,
  firstCurrency,
  firstCoins,
  currencies,
  transferChannels,
  sums,
  onChange,
  onRemove,
}: {
  part: SecondPart;
  firstCurrency: string;
  firstCoins: bigint;
  currencies: Currency[];
  transferChannels: string[];
  sums: ReturnType<typeof partSums>;
  onChange: (part: SecondPart) => void;
  onRemove: () => void;
}) {
  const set = (patch: Partial<SecondPart>) => onChange({ ...part, ...patch });
  const field =
    'h-12 w-full rounded-xl bg-surface-sunken px-3 text-end text-xl font-semibold tabular-nums text-content outline-none ring-1 ring-transparent focus:ring-primary';
  return (
    <section className="space-y-3 rounded-3xl bg-surface p-4 shadow-[var(--shadow-lg)] ring-2 ring-primary/30">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-content">العملة الثانية</h3>
        <button type="button" onClick={onRemove} className="text-xs font-semibold text-danger-text hover:underline">
          إزالة
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <select
          value={part.currency}
          onChange={(event) => set({ currency: event.target.value, price: '', percent: '' })}
          aria-label="عملة الدفعة الثانية"
          className="h-10 rounded-full bg-surface px-3 text-sm font-semibold text-content shadow-[var(--shadow-sm)] ring-1 ring-border-subtle outline-none focus:ring-primary"
        >
          {currencies
            .filter((entry) => entry.code !== firstCurrency)
            .map((entry) => (
              <option key={entry.code} value={entry.code}>
                {entry.code}
              </option>
            ))}
        </select>
        <div className="flex gap-1 rounded-full bg-surface-sunken p-1">
          {(['CASH', 'BROKER', 'SPLIT'] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => set({ mode: option })}
              aria-pressed={part.mode === option}
              className={cn(
                'h-8 rounded-full px-3 text-xs font-medium transition-colors',
                part.mode === option ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
              )}
            >
              {option === 'CASH' ? 'نقداً' : option === 'BROKER' ? 'بنك' : 'مزدوج'}
            </button>
          ))}
        </div>
      </div>

      {part.mode !== 'CASH' && (
        <select
          value={part.account}
          onChange={(event) => set({ account: event.target.value })}
          aria-label="الحساب الذي دفع إليه"
          className="h-11 w-full rounded-xl bg-surface-sunken px-3 text-sm font-medium text-content outline-none ring-1 ring-transparent focus:ring-primary"
        >
          {transferChannels.map((entry) => (
            <option key={entry} value={entry}>
              {entry}
            </option>
          ))}
        </select>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-xs text-content-tertiary">ما استلمته ({part.currency})</span>
          <input
            type="text"
            dir="ltr"
            inputMode="decimal"
            autoComplete="off"
            data-zoom-safe=""
            value={part.received}
            placeholder="0.00"
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => set({ received: sanitiseAmount(event.target.value, sums.decimals) })}
            className={cn('mt-1', field)}
          />
        </label>
        <label className="block">
          <span className="text-xs text-content-tertiary">{sums.byPercent ? 'النسبة %' : `سعر USDT بـ${part.currency}`}</span>
          <input
            type="text"
            dir="ltr"
            inputMode="decimal"
            autoComplete="off"
            data-zoom-safe=""
            value={sums.byPercent ? part.percent : part.price}
            placeholder={sums.byPercent ? '0' : '0.0000'}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) =>
              sums.byPercent ? set({ percent: sanitiseAmount(event.target.value, 2) }) : set({ price: sanitiseAmount(event.target.value, 6) })
            }
            className={cn('mt-1', field)}
          />
        </label>
      </div>

      {part.mode === 'SPLIT' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-xs text-content-tertiary">منها بالتحويل ({part.currency})</span>
            <input
              type="text"
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              data-zoom-safe=""
              value={part.bankPart}
              placeholder="0.00"
              onChange={(event) => set({ bankPart: sanitiseAmount(event.target.value, sums.decimals) })}
              className={cn('mt-1', field, sums.bankTooBig && 'ring-danger')}
            />
          </label>
          <div className="block">
            <span className="text-xs text-content-tertiary">والباقي نقداً ({part.currency})</span>
            <p className="mt-1 flex h-12 items-center justify-end rounded-xl bg-surface-sunken px-3 text-xl font-semibold tabular-nums text-content-secondary ltr-content">
              {formatScaled((sums.split?.cash ?? (sums.bankTooBig ? 0n : sums.total)).toString(), sums.decimals)}
            </p>
          </div>
        </div>
      )}

      {part.mode !== 'CASH' && (
        <PhotoField label="صورة تحويل الزبون (العملة الثانية)" attach="إرفاق صورة" value={part.photo} onChange={(photo) => set({ photo })} />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-primary-subtle px-3 py-2 text-sm">
        <span dir="ltr" className="text-content-secondary">
          {plain(firstCoins, 2)} USDT ({firstCurrency}) + {plain(sums.coins, 2)} USDT ({part.currency})
        </span>
        <span dir="ltr" className="font-bold tabular-nums text-primary-text">= {plain(firstCoins + sums.coins, 2)} USDT</span>
      </div>
    </section>
  );
}
