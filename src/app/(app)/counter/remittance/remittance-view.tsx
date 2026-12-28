'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ClipboardPen,
  Check,
  Loader2,
  Printer,
  RotateCcw,
  ScanLine,
  CheckCircle2,
  ArrowLeftRight,
} from 'lucide-react';
import { DraftNotice, useDraft, useLatestDraft } from '@/ui/draft';
import { useLocale } from '@/i18n/provider';
import { normalizeDigits } from '@/core/money/money';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button } from '@/ui/primitives';
import { ShareButton } from '@/ui/share';
import { AutoPrintToggle, printAfterRecording } from '@/ui/auto-print';
import { useToast } from '@/ui/overlay';
import { Field, Input } from '@/ui/form';
import { cn } from '@/ui/utils';
import { PhotoField } from '@/ui/photo-field';
import { intakeShares } from '@/modules/exchange/intake-split';
import { priceRemittance, type FeeKind } from '@/modules/exchange/remittance-pricing';
import { RemittancePrices, type PriceRow } from './remittance-prices';
import { UnpricedRemittances } from './remittance-unpriced';
import { OwnCurrencyPanel, PaymentSummary, SecondCurrencyPanel, type PaymentLine } from './second-currency-panel';
import { boardPrice, convertPaid, exchangeProfit, pairFor, type PairRate } from '@/modules/exchange/second-currency';

/**
 * The remittance tool.
 *
 * A remittance is not a conversion, so this is deliberately not the exchange
 * card wearing a different label. There is one currency and two figures, and
 * the whole commercial content of the transaction is the gap between them: what
 * the customer settles, and what the correspondent's price list charges.
 *
 * Both figures are typed. The commission takes several forms depending on the
 * destination and the size — a flat fee, a percentage, sometimes only a worse
 * rate — and a screen that insisted on one formula would be wrong for most of
 * them. So the branch's earning is shown as a consequence of the two numbers
 * rather than as a third field to reconcile.
 *
 * There is no pending state. The correspondent takes the money and is the one
 * obliged to deliver it; the branch has nothing left to wait on, and a status
 * that only ever had one value would be a box nobody would ever tick.
 */

interface Currency {
  code: string;
  nameEn: string;
  nameAr: string;
  symbol: string;
  decimals: number;
}

interface Config {
  destinations: string[];
  transferChannels: string[];
  prices: PriceRow[];
  currencies: Currency[];
  /** The board's cash prices, scaled 1e8, as strings off the wire. */
  rates: { baseCode: string; quoteCode: string; buyRate: string; sellRate: string; midRate: string }[];
}

/** What can keep a remittance from being recorded, each with its own line on the screen. */
type Missing =
  | 'destination'
  | 'gross'
  | 'net'
  | 'margin'
  | 'recipientName'
  | 'payoutChannel'
  | 'recipientPhone'
  | 'payoutSplit'
  | 'beneficiaryPhone'
  | 'intakeSplit'
  | 'second';

type Direction = 'OUT' | 'IN';

export function RemittanceView({
  config,
  permissions,
}: {
  config: Config;
  permissions: string[];
}) {
  const { t, ln } = useLocale();
  const router = useRouter();
  const toast = useToast();

  const [direction, setDirection] = useState<Direction>('OUT');
  /** Only writing down what was taken, rather than a whole remittance. */
  const [quick, setQuick] = useState(false);
  const [currency, setCurrency] = useState(config.currencies[0]?.code ?? 'ILS');
  const [destination, setDestination] = useState(config.destinations[0] ?? '');
  /**
   * Through the office's PayPal account rather than the correspondent: in
   * dollars, with no destination, and its own balance, count and group.
   */
  const [paypal, setPaypal] = useState(false);
  /** PayPal received: what it is paid out in — shekels, mostly — not the dollars that came. */
  const [payCurrency, setPayCurrency] = useState('ILS');
  const paypalReady = config.currencies.some((entry) => entry.code === 'USD');
  const chooseNetwork = (next: boolean) => {
    if (next === paypal) return;
    setPaypal(next);
    setCurrency(next ? 'USD' : (config.currencies[0]?.code ?? 'ILS'));
    setSum('');
    setDone(null);
  };

  /*
   * The two figures, in the order the counter meets them.
   *
   * Sending, the customer's total comes first and the correspondent's price
   * second. Receiving, the correspondent's credit comes first and what is
   * counted out to the customer second. Either way the first is the larger and
   * the branch keeps the difference, which is why one pair of fields serves
   * both directions instead of four.
   */
  const [gross, setGross] = useState('');
  const [net, setNet] = useState('');

  /*
   * The sum being sent, when the destination has a price. The two figures below
   * are worked out from it, and stay open: the deal in front of the teller can
   * always differ from the list.
   */
  const [sum, setSum] = useState('');
  /** How the customer pays: notes, a transfer to an office account, or part of each. */
  const [paidVia, setPaidVia] = useState<'CASH' | 'TRANSFER' | 'SPLIT'>('CASH');
  /** Paid both ways: the part that came by transfer. */
  const [bankPart, setBankPart] = useState('');
  /**
   * Part handed over in other money, in notes, at a price agreed at the counter:
   * which money, how much of it, and the price as the board writes the pair.
   */
  const [secondOn, setSecondOn] = useState(false);
  const [secondCurrency, setSecondCurrency] = useState('');
  const [secondAmount, setSecondAmount] = useState('');
  const [secondPrice, setSecondPrice] = useState('');
  /** The other money transferred into an office account rather than handed over. */
  const [secondByTransfer, setSecondByTransfer] = useState(false);
  const [secondChannel, setSecondChannel] = useState(config.transferChannels[0] ?? '');
  const [intakeChannel, setIntakeChannel] = useState(config.transferChannels[0] ?? '');
  /** Receiving: how the one collecting it is paid — notes, a transfer, or part of each. */
  const [payVia, setPayVia] = useState<'CASH' | 'TRANSFER' | 'SPLIT'>('CASH');
  const [payoutChannel, setPayoutChannel] = useState(config.transferChannels[0] ?? '');
  const [payoutAccount, setPayoutAccount] = useState('');
  /** Paid both ways: the part sent by transfer. */
  const [payoutPart, setPayoutPart] = useState('');
  /** What reaches the beneficiary, and the word for its money. For showing only. */
  const [delivered, setDelivered] = useState('');
  const [deliveredUnit, setDeliveredUnit] = useState('جنيه');
  /** A photo of what the customer paid, shrunk and ready to send. */
  const [proof, setProof] = useState<string | null>(null);
  /** A photo of who the remittance is for. */
  const [beneficiaryPhoto, setBeneficiaryPhoto] = useState<string | null>(null);

  const [counterpartyName, setCounterpartyName] = useState('');
  const [counterpartyPhone, setCounterpartyPhone] = useState('');
  /** The beneficiary's photo being read for their number: under way, filled in, or nothing found. */
  const [beneficiaryRead, setBeneficiaryRead] = useState<'idle' | 'reading' | 'filled' | 'none'>('idle');
  /** The number the photo gave: replaced by the next photo's, never over one the teller typed. */
  const readNumber = useRef<string | null>(null);
  const readTurn = useRef(0);
  /** Receiving: who collects the money here. */
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [recipientIdNumber, setRecipientIdNumber] = useState('');
  const [notes, setNotes] = useState('');

  const [posting, setPosting] = useState(false);
  const [done, setDone] = useState<{ id: string; reference: string } | null>(null);

  const grossRef = useRef<HTMLInputElement>(null);

  const selected = config.currencies.find((entry) => entry.code === currency);
  const decimals = selected?.decimals ?? 2;
  // The paid figure's own places: PayPal received may be paid out in other money.
  const payDecimals =
    paypal && direction === 'IN'
      ? (config.currencies.find((entry) => entry.code === payCurrency)?.decimals ?? 2)
      : decimals;

  const grossValue = scaleAmount(gross);
  const netValue = scaleAmount(net);
  // Paid out in other money, the two figures are not comparable: the server prices it.
  const paidIn = paypal && direction === 'IN' ? payCurrency : currency;
  const converted = paidIn !== currency;
  const margin = converted ? 0n : grossValue - netValue;

  const outgoing = direction === 'OUT';

  // Part in other money: what it comes to, and what is left to pay in the remittance's own.
  const boardRates: PairRate[] = config.rates.map((rate) => ({
    baseCode: rate.baseCode,
    quoteCode: rate.quoteCode,
    buyRate: BigInt(rate.buyRate),
    sellRate: BigInt(rate.sellRate),
    midRate: BigInt(rate.midRate),
  }));
  const usingSecond = outgoing && secondOn && Boolean(secondCurrency) && secondCurrency !== currency;
  const secondPair = usingSecond ? pairFor(secondCurrency, currency, boardRates) : null;
  const secondAmountValue = scaleAmount(secondAmount);
  const secondPriceValue = scaleAmount(secondPrice);
  const secondValue =
    secondPair && secondAmountValue > 0n && secondPriceValue > 0n
      ? convertPaid(secondAmountValue, secondCurrency, secondPair, secondPriceValue, decimals)
      : 0n;
  const secondTooMuch = usingSecond && secondValue > 0n && grossValue > 0n && secondValue > grossValue;
  const secondRest = usingSecond && secondValue > 0n && grossValue > 0n ? grossValue - secondValue : null;
  const secondBad = outgoing && secondOn && (!usingSecond || secondValue <= 0n || secondTooMuch);
  const secondTransferred = usingSecond && secondByTransfer && Boolean(secondChannel);
  /** What is still paid in the remittance's money; all of it without other money. */
  const ownPart = usingSecond && secondValue > 0n ? grossValue - secondValue : grossValue;

  // With other money the rest comes one way: notes, or a transfer of all of it.
  const method = outgoing && secondOn && paidVia === 'SPLIT' ? 'CASH' : paidVia;
  const byTransfer = outgoing && method !== 'CASH' && ownPart > 0n;
  const splitting = outgoing && method === 'SPLIT';
  const bankValue = scaleAmount(bankPart);
  const split = splitting ? intakeShares(grossValue, bankValue) : null;
  const bankTooBig = splitting && bankValue > 0n && bankValue >= grossValue;
  const canSeeMargin = permissions.includes('exchange.margin.view');
  // Receiving, what goes by transfer: all of it, or the part typed; the rest in notes.
  const paysByTransfer = !outgoing && payVia !== 'CASH';
  const payoutPartValue = scaleAmount(payoutPart);
  const payoutBank = !paysByTransfer ? 0n : payVia === 'TRANSFER' ? netValue : payoutPartValue;
  const payoutSplitBad =
    !outgoing && payVia === 'SPLIT' && (payoutPartValue <= 0n || payoutPartValue >= netValue);


  /** How the customer paid, line by line, for the summary under the payment. */
  const paymentLines: PaymentLine[] = [];
  if (outgoing && grossValue > 0n) {
    const own = (amount: bigint, account: string | null) =>
      amount > 0n && paymentLines.push({ amount: formatScaled(amount.toString(), decimals), currency, account });
    if (split) {
      own(split.cash, null);
      own(split.broker, intakeChannel);
    } else {
      own(ownPart, byTransfer ? intakeChannel : null);
    }
    if (usingSecond && secondValue > 0n && !secondTooMuch) {
      paymentLines.push({
        amount: formatScaled(secondAmountValue.toString(), config.currencies.find((entry) => entry.code === secondCurrency)?.decimals ?? 2),
        currency: secondCurrency,
        account: secondTransferred ? secondChannel : null,
        comesTo: formatScaled(secondValue.toString(), decimals),
      });
    }
  }

  /** Choosing the other money puts the board's price for it in the price box, to be changed at will. */
  const chooseSecond = (code: string) => {
    setSecondCurrency(code);
    setSecondAmount('');
    setDone(null);
    if (!code || code === currency) {
      setSecondPrice('');
      return;
    }
    const pair = pairFor(code, currency, boardRates);
    const board = boardPrice(code, pair);
    setSecondPrice(board !== null ? plainAmount(board) : '');
  };

  // The remittance's money changed under it: the pair is another, so is its price.
  /** Set by a restored draft, whose other money and price stand as they were left. */
  const keptSecond = useRef(false);
  useEffect(() => {
    if (keptSecond.current) {
      keptSecond.current = false;
      return;
    }
    if (!secondOn) return;
    chooseSecond(secondCurrency && secondCurrency !== currency ? secondCurrency : (config.currencies.find((entry) => entry.code !== currency)?.code ?? ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currency]);

  const reset = () => {
    setGross('');
    setNet('');
    setSum('');
    setDelivered('');
    setProof(null);
    setBeneficiaryPhoto(null);
    setBeneficiaryRead('idle');
    readNumber.current = null;
    setPaidVia('CASH');
    setBankPart('');
    setSecondOn(false);
    setSecondAmount('');
    setSecondPrice('');
    setSecondByTransfer(false);
    setCounterpartyName('');
    setCounterpartyPhone('');
    setRecipientName('');
    setRecipientPhone('');
    setRecipientIdNumber('');
    setNotes('');
    setDone(null);
    grossRef.current?.focus();
  };

  /*
   * Everything standing in the way, checked here so the teller is told before
   * the customer is quoted. The server checks all of it again — this is the
   * courteous version, not the trusted one.
   */
  // The first thing standing in the way, named under the button: a faded button says nothing.
  const missing: Missing | null = !paypal && !destination
    ? 'destination'
    : grossValue <= 0n
      ? 'gross'
      : // Sending, the correspondent's price can follow once it is known.
        !outgoing && netValue <= 0n
        ? 'net'
        : netValue > 0n && margin < 0n
          ? 'margin'
          : // Received, the money is handed to someone: who, by name. Who sent it is not asked.
            !outgoing && !recipientName.trim()
            ? 'recipientName'
            : // Sent to a bank or a wallet: where, and a number to reach who it is for.
              paysByTransfer && !payoutChannel
              ? 'payoutChannel'
              : paysByTransfer && !recipientPhone.trim()
                ? 'recipientPhone'
                : payoutSplitBad
                  ? 'payoutSplit'
                  : // A transfer belongs to someone who can be reached; the server insists too.
                    (byTransfer || secondTransferred) && !counterpartyPhone.trim()
                    ? 'beneficiaryPhone'
                    : splitting && !split
                      ? 'intakeSplit'
                      : secondBad
                        ? 'second'
                        : null;
  const blocked = missing !== null;

  const submit = async () => {
    if (blocked) return;
    setPosting(true);
    try {
      const result = await api.post<{ id: string; reference: string }>('/api/exchange/remittance', {
        direction,
        paypal,
        currency: paypal ? 'USD' : currency,
        payCurrency: paypal && !outgoing ? payCurrency : null,
        destination: paypal ? 'باي بال' : destination,
        gross: unscale(grossValue),
        net: netValue > 0n ? unscale(netValue) : null,
        // Sending, what reaches the beneficiary; receiving, what the sender paid abroad.
        delivered: delivered || null,
        deliveredUnit: delivered ? deliveredUnit.trim() : null,
        counterpartyName: outgoing ? counterpartyName.trim() || null : null,
        counterpartyPhone: outgoing ? counterpartyPhone.trim() || null : null,
        recipientName: outgoing ? null : recipientName.trim() || null,
        recipientPhone: outgoing ? null : recipientPhone.trim() || null,
        recipientIdNumber: outgoing ? null : recipientIdNumber.trim() || null,
        notes: notes.trim() || null,
        intakeChannel: byTransfer ? intakeChannel : null,
        // With other money in notes, a transfer is of the rest only: the two together are a split.
        intakeTransfer: split ? unscale(split.broker) : byTransfer && usingSecond && secondValue > 0n ? unscale(ownPart) : null,
        second:
          usingSecond && secondValue > 0n
            ? {
                currency: secondCurrency,
                amount: unscale(secondAmountValue),
                price: unscale(secondPriceValue),
                channel: secondTransferred ? secondChannel : null,
              }
            : null,
        proof: outgoing ? proof : null,
        beneficiary: outgoing ? beneficiaryPhoto : null,
        notice: outgoing ? null : proof,
        payoutBank: payoutBank > 0n ? unscale(payoutBank) : null,
        payoutChannel: payoutBank > 0n ? payoutChannel : null,
        payoutAccount: payoutBank > 0n ? payoutAccount.trim() || null : null,
      });

      toast.success(t('remittance.recorded'), result.reference);
      printAfterRecording(result.id, permissions);
      setDone(result);
      draft.clear();
      setGross('');
      setNet('');
      setSum('');
      setDelivered('');
      setProof(null);
      setBeneficiaryPhoto(null);
      setBeneficiaryRead('idle');
      readNumber.current = null;
      setPaidVia('CASH');
      setBankPart('');
      setSecondOn(false);
      setSecondAmount('');
      setSecondPrice('');
      setSecondByTransfer(false);
      setPayVia('CASH');
      setPayoutPart('');
      setPayoutAccount('');
      setCounterpartyName('');
      setCounterpartyPhone('');
    setRecipientName('');
    setRecipientPhone('');
    setRecipientIdNumber('');
      setNotes('');
      router.refresh();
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

  // This destination's price in this currency, when the manager has set one.
  const price = outgoing && !paypal
    ? config.prices.find((row) => row.destination === destination && row.currency === currency)
    : undefined;

  const applySum = useCallback(
    (typed: string) => {
      setSum(typed);
      setDone(null);
      if (!price) return;
      const amount = scaleAmount(typed);
      if (amount <= 0n) {
        setGross('');
        setNet('');
        return;
      }
      const worked = priceRemittance(
        amount,
        {
          charge: { kind: price.chargeKind as FeeKind, value: BigInt(price.chargeValue) },
          cost: { kind: price.costKind as FeeKind, value: BigInt(price.costValue) },
        },
        decimals,
      );
      setGross(plainAmount(worked.collected));
      setNet(plainAmount(worked.cost));
    },
    [price, decimals],
  );

  // A different destination or currency prices the same sum again.
  const priceKey = price?.id ?? '';
  /** The price a restored draft was worked out at: its figures stand as they were left. */
  const keptPrice = useRef<string | null>(null);
  useEffect(() => {
    const kept = keptPrice.current;
    keptPrice.current = null;
    if (kept === priceKey) return;
    if (sum) applySum(sum);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceKey]);

  // After the pricing effect above, which must not take the restored figures for new ones.
  const draft = useDraft({
    form: 'remittance',
    values: {
      direction,
      currency,
      destination,
      paypal,
      payCurrency,
      gross,
      net,
      sum,
      paidVia,
      bankPart,
      secondOn,
      secondCurrency,
      secondAmount,
      secondPrice,
      secondByTransfer,
      secondChannel,
      intakeChannel,
      payVia,
      payoutChannel,
      payoutAccount,
      payoutPart,
      delivered,
      deliveredUnit,
      counterpartyName,
      counterpartyPhone,
      recipientName,
      recipientPhone,
      recipientIdNumber,
      notes,
    },
    photos: { proof, beneficiary: beneficiaryPhoto },
    empty:
      ![
        gross,
        net,
        sum,
        bankPart,
        secondAmount,
        payoutAccount,
        payoutPart,
        delivered,
        counterpartyName,
        counterpartyPhone,
        recipientName,
        recipientPhone,
        recipientIdNumber,
        notes,
      ].some((text) => text.trim()) &&
      !proof &&
      !beneficiaryPhoto,
    sending: posting,
    restore: (kept, photos) => {
      const way = kept.direction ?? 'OUT';
      const viaPaypal = Boolean(kept.paypal) && paypalReady;
      const place = kept.destination ?? '';
      setDirection(way);
      // Figures belong to their money and destination: where either is no longer offered, they are asked again.
      if (
        config.currencies.some((entry) => entry.code === kept.currency) &&
        (viaPaypal || (!kept.paypal && (place === destination || config.destinations.includes(place))))
      ) {
        keptPrice.current =
          (way === 'OUT' && !viaPaypal
            ? config.prices.find((row) => row.destination === place && row.currency === kept.currency)?.id
            : undefined) ?? '';
        setPaypal(viaPaypal);
        setCurrency(kept.currency!);
        if (!viaPaypal) setDestination(place);
        if (config.currencies.some((entry) => entry.code === kept.payCurrency)) setPayCurrency(kept.payCurrency!);
        setGross(kept.gross ?? '');
        setNet(kept.net ?? '');
        setSum(kept.sum ?? '');
        setPaidVia(kept.paidVia ?? 'CASH');
        setBankPart(kept.bankPart ?? '');
        // The other money, where it is still taken.
        if (kept.secondOn && config.currencies.some((entry) => entry.code === kept.secondCurrency)) {
          keptSecond.current = kept.currency !== currency;
          setSecondOn(true);
          setSecondCurrency(kept.secondCurrency!);
          setSecondAmount(kept.secondAmount ?? '');
          setSecondPrice(kept.secondPrice ?? '');
          setSecondByTransfer(Boolean(kept.secondByTransfer) && config.transferChannels.length > 0);
          if (kept.secondChannel && config.transferChannels.includes(kept.secondChannel)) setSecondChannel(kept.secondChannel);
        }
        setPayVia(kept.payVia ?? 'CASH');
        setPayoutPart(kept.payoutPart ?? '');
        setDelivered(kept.delivered ?? '');
        if (kept.deliveredUnit) setDeliveredUnit(kept.deliveredUnit);
      }
      if (kept.intakeChannel && config.transferChannels.includes(kept.intakeChannel)) {
        setIntakeChannel(kept.intakeChannel);
      }
      if (kept.payoutChannel && config.transferChannels.includes(kept.payoutChannel)) {
        setPayoutChannel(kept.payoutChannel);
      }
      setPayoutAccount(kept.payoutAccount ?? '');
      setCounterpartyName(kept.counterpartyName ?? '');
      setCounterpartyPhone(kept.counterpartyPhone ?? '');
      setRecipientName(kept.recipientName ?? '');
      setRecipientPhone(kept.recipientPhone ?? '');
      setRecipientIdNumber(kept.recipientIdNumber ?? '');
      setNotes(kept.notes ?? '');
      if (typeof photos.proof === 'string') setProof(photos.proof);
      if (typeof photos.beneficiary === 'string') setBeneficiaryPhoto(photos.beneficiary);
    },
  });
  // Back where work was left unfinished.
  useLatestDraft(['remittance', 'remittance-quick'], (form) => setQuick(form === 'remittance-quick'));

  const canPrice = permissions.includes('exchange.rate.manage');

  const tabs = (
    <div dir="rtl" className="grid grid-cols-3 gap-2 rounded-2xl bg-surface-sunken p-1.5">
      {(['OUT', 'IN', 'QUICK'] as const).map((option) => {
        const chosen = option === 'QUICK' ? quick : !quick && direction === option;
        const Icon =
          option === 'OUT' ? ArrowUpRight : option === 'IN' ? ArrowDownLeft : ClipboardPen;
        return (
          <button
            key={option}
            type="button"
            onClick={() => {
              setQuick(option === 'QUICK');
              if (option !== 'QUICK' && option !== direction) {
                setDirection(option);
                setProof(null);
                setDelivered('');
              }
              setDone(null);
            }}
            aria-pressed={chosen}
            className={cn(
              'flex min-h-12 items-center justify-center gap-1.5 rounded-xl px-1 text-sm font-semibold transition-colors',
              chosen
                ? 'bg-surface text-content shadow-[var(--shadow-sm)]'
                : 'text-content-tertiary hover:text-content-secondary',
            )}
          >
            <Icon className="size-4 shrink-0" />
            {option === 'OUT'
              ? t('remittance.outgoing')
              : option === 'IN'
                ? t('remittance.incoming')
                : t('remittance.quick')}
          </button>
        );
      })}
    </div>
  );

  if (quick) {
    return (
      <div className="mx-auto w-full max-w-xl space-y-4">
        {tabs}
        <QuickRemittance currencies={config.currencies} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="mx-auto w-full max-w-xl space-y-4"
    >
      {tabs}

      <DraftNotice
        restored={draft.restored}
        onClear={() => {
          draft.clear();
          setPayVia('CASH');
          setPayoutPart('');
          setPayoutAccount('');
          reset();
        }}
      />

      {/* ============ Through the correspondent, or the PayPal account ============ */}
      <div dir="rtl" className="grid grid-cols-2 gap-1 rounded-full bg-surface-sunken p-1">
        {([false, true] as const).map((option) => (
          <button
            key={String(option)}
            type="button"
            aria-pressed={paypal === option}
            disabled={option && !paypalReady}
            onClick={() => chooseNetwork(option)}
            className={cn(
              'h-10 rounded-full text-sm font-semibold transition-colors disabled:opacity-40',
              paypal === option
                ? option
                  ? 'bg-[#003087] text-white shadow-[var(--shadow-sm)]'
                  : 'bg-surface text-content shadow-[var(--shadow-sm)]'
                : 'text-content-tertiary hover:text-content-secondary',
            )}
          >
            {option ? t('remittance.paypal') : t('remittance.regular')}
          </button>
        ))}
      </div>

      {paypal ? (
        <p className="rounded-2xl bg-surface p-4 text-sm text-content-secondary ring-1 ring-border-subtle">
          {outgoing ? t('remittance.paypalOutHint') : t('remittance.paypalInHint')}
        </p>
      ) : (
      <div className="grid gap-3 rounded-2xl bg-surface p-4 ring-1 ring-border-subtle sm:grid-cols-2">
        <label className="block">
          <span className="text-xs text-content-tertiary">{t('remittance.destination')}</span>
          {config.destinations.length === 0 ? (
            <p className="mt-1 flex h-12 items-center rounded-xl bg-surface-sunken px-3 text-sm text-danger-text">
              {t('remittance.noDestinations')}
            </p>
          ) : (
            <select
              value={destination}
              onChange={(event) => {
                setDestination(event.target.value);
                setDone(null);
              }}
              className="mt-1 h-12 w-full rounded-xl bg-surface-sunken px-3 text-base font-medium text-content outline-none ring-1 ring-transparent focus:ring-primary"
            >
              {config.destinations.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </select>
          )}
        </label>

        <label className="block">
          <span className="text-xs text-content-tertiary">{t('remittance.currency')}</span>
          <select
            value={currency}
            onChange={(event) => {
              setCurrency(event.target.value);
              setDone(null);
            }}
            className="mt-1 h-12 w-full rounded-xl bg-surface-sunken px-3 text-base font-medium text-content outline-none ring-1 ring-transparent focus:ring-primary"
          >
            {config.currencies.map((entry) => (
              <option key={entry.code} value={entry.code}>
                {entry.code} — {ln(entry as unknown as Record<string, unknown>, 'name')}
              </option>
            ))}
          </select>
        </label>
      </div>
      )}

      {/*
        ============ The sum, on this destination's price ============
        Only with a price to work from. It fills the two figures below it.
      */}
      {price && (
        <AmountRow
          label={t('remittance.sum')}
          hint={t('remittance.sumHint')}
          code={currency}
          decimals={decimals}
          value={sum}
          onType={(raw) => applySum(sanitiseAmount(raw, decimals))}
        />
      )}

      {/* ============ The two figures ============ */}
      <section className="space-y-2 rounded-3xl bg-surface p-2 shadow-[var(--shadow-lg)] ring-1 ring-border-subtle">
        <AmountRow
          label={
            outgoing
              ? t('remittance.customerPays')
              : paypal
                ? t('remittance.paypalCredits')
                : t('remittance.correspondentCredits')
          }
          hint={
            outgoing
              ? t('remittance.customerPaysHint')
              : paypal
                ? t('remittance.paypalCreditsHint')
                : t('remittance.correspondentCreditsHint')
          }
          code={currency}
          decimals={decimals}
          value={gross}
          onType={(raw) => {
            setDone(null);
            setGross(sanitiseAmount(raw, decimals));
          }}
          inputRef={grossRef}
          hero
        />

        <AmountRow
          label={
            !outgoing
              ? t('remittance.customerReceives')
              : paypal
                ? t('remittance.paypalCharges')
                : t('remittance.correspondentCharges')
          }
          hint={
            outgoing ? t('remittance.priceLaterHint') : t('remittance.customerReceivesHint')
          }
          code={paidIn}
          decimals={payDecimals}
          value={net}
          onType={(raw) => {
            setDone(null);
            setNet(sanitiseAmount(raw, payDecimals));
          }}
        />
        {/* PayPal received: dollars in, handed over in whichever money the customer takes. */}
        {paypal && !outgoing && (
          <div className="flex flex-wrap items-center gap-1.5 px-1">
            <span className="text-xs text-content-tertiary">{t('remittance.payCurrency')}</span>
            {config.currencies.map((entry) => (
              <button
                key={entry.code}
                type="button"
                aria-pressed={payCurrency === entry.code}
                onClick={() => {
                  setPayCurrency(entry.code);
                  setNet('');
                  setDone(null);
                }}
                className={cn(
                  'h-8 rounded-full px-3 text-xs font-semibold transition-colors',
                  payCurrency === entry.code
                    ? 'bg-primary text-white'
                    : 'bg-surface-sunken text-content-secondary hover:text-content',
                )}
              >
                {entry.code}
              </button>
            ))}
            {converted && grossValue > 0n && netValue > 0n && (
              <span className="ms-auto text-xs tabular-nums text-content-secondary ltr-content">
                1 {currency} = {(Number(netValue) / Number(grossValue)).toFixed(4)} {paidIn}
              </span>
            )}
          </div>
        )}
      </section>

      {/*
        ============ The other money ============
        Sending, what reaches the beneficiary there; receiving, what the sender
        paid there. Shown on the deal, never counted.
      */}
      {(
        <div className="rounded-2xl bg-surface p-4 ring-1 ring-border-subtle">
          <span className="text-xs font-medium text-content-secondary">
            {outgoing ? t('remittance.delivered') : t('remittance.sentAbroad')}
          </span>
          <p className="text-[0.6875rem] text-content-tertiary">
            {outgoing ? t('remittance.deliveredHint') : t('remittance.sentAbroadHint')}
          </p>
          <div className="mt-2 flex items-center gap-3">
            <input
              aria-label={t('remittance.deliveredUnit')}
              list="remittance-units"
              maxLength={20}
              autoComplete="off"
              value={deliveredUnit}
              onChange={(event) => setDeliveredUnit(event.target.value)}
              className="h-11 w-24 shrink-0 rounded-xl bg-surface-sunken px-3 text-center text-sm font-semibold text-content outline-none ring-1 ring-transparent focus:ring-primary"
            />
            <datalist id="remittance-units">
              {['جنيه', 'شيكل', 'دولار', 'دينار', 'يورو', 'ليرة', 'درهم', 'ريال'].map((unit) => (
                <option key={unit} value={unit} />
              ))}
            </datalist>
            <input
              type="text"
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              data-zoom-safe=""
              aria-label={outgoing ? t('remittance.delivered') : t('remittance.sentAbroad')}
              value={delivered}
              placeholder="0"
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                setDone(null);
                setDelivered(sanitiseAmount(event.target.value, 2));
              }}
              className="min-w-0 flex-1 bg-transparent text-end text-2xl font-semibold tabular-nums tracking-tight text-content outline-none placeholder:text-content-tertiary sm:text-3xl"
            />
          </div>
          {/* The usual money in one tap; anything else is typed in the small box. */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {['جنيه', 'شيكل', 'دولار', 'دينار', 'يورو', 'ليرة', 'درهم', 'ريال'].map((unit) => (
              <button
                key={unit}
                type="button"
                aria-pressed={deliveredUnit === unit}
                onClick={() => setDeliveredUnit(unit)}
                className={cn(
                  'h-8 rounded-full px-3 text-xs font-semibold transition-colors',
                  deliveredUnit === unit
                    ? 'bg-primary text-white'
                    : 'bg-surface-sunken text-content-secondary hover:text-content',
                )}
              >
                {unit}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* The earning, as a consequence of the two figures above it. */}
      {canSeeMargin && !converted && grossValue > 0n && netValue > 0n && (
        <p
          className={cn(
            'text-center text-sm',
            margin < 0n ? 'text-danger-text' : 'text-content-secondary',
          )}
        >
          {margin < 0n ? t('remittance.belowCost') : t('remittance.margin')}{' '}
          <span className="font-semibold tabular-nums text-content ltr-content">
            {formatScaled(margin.toString(), decimals)} {currency}
          </span>
        </p>
      )}

      {/* ============ How the customer pays ============ */}
      {outgoing && (
        <div className="rounded-2xl bg-surface p-3 ring-1 ring-border-subtle">
          {secondOn ? (
            // Two currencies: each its own panel, each paid in notes or by transfer.
            <>
              <p className="mb-3 text-xs font-medium text-content-secondary">{t('machine.intakeTitle')}</p>
              <OwnCurrencyPanel
                currency={currency}
                amount={grossValue > 0n && !secondTooMuch ? formatScaled(ownPart.toString(), decimals) : null}
                byTransfer={method === 'TRANSFER'}
                onByTransfer={(next) => {
                  setPaidVia(next ? 'TRANSFER' : 'CASH');
                  setDone(null);
                }}
                channel={intakeChannel}
                onChannel={setIntakeChannel}
                channels={config.transferChannels}
              />
            </>
          ) : (
          <>
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-content-secondary">
              {t('machine.intakeTitle')}
            </span>
            <div dir="ltr" className="flex gap-1 rounded-full bg-surface-sunken p-1">
              {(['CASH', 'TRANSFER', 'SPLIT'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={method === option}
                  disabled={option !== 'CASH' && config.transferChannels.length === 0}
                  onClick={() => {
                    setPaidVia(option);
                    setDone(null);
                  }}
                  className={cn(
                    'h-9 rounded-full px-4 text-sm font-medium transition-colors disabled:opacity-40',
                    method === option
                      ? 'bg-surface text-content shadow-[var(--shadow-sm)]'
                      : 'text-content-tertiary hover:text-content-secondary',
                  )}
                >
                  {option === 'CASH'
                    ? t('machine.intakeCash')
                    : option === 'TRANSFER'
                      ? t('machine.intakeTransfer')
                      : t('machine.intakeSplit')}
                </button>
              ))}
            </div>
          </div>
          {byTransfer && (
            <label className="mt-3 block">
              <span className="text-xs text-content-tertiary">{t('machine.intakeInto')}</span>
              <select
                value={intakeChannel}
                onChange={(event) => setIntakeChannel(event.target.value)}
                className="mt-1 h-12 w-full rounded-xl bg-surface-sunken px-3 text-base font-medium text-content outline-none ring-1 ring-transparent focus:ring-primary"
              >
                {config.transferChannels.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry}
                  </option>
                ))}
              </select>
            </label>
          )}
          {splitting && (
            <div className="mt-3 space-y-2">
              <p className="text-[0.6875rem] text-content-tertiary">
                {t('machine.intakeSplitRemittance')}
              </p>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs text-content-tertiary">
                    {t('machine.intakeBankLeg')}
                  </span>
                  <input
                    type="text"
                    dir="ltr"
                    inputMode="decimal"
                    autoComplete="off"
                    data-zoom-safe=""
                    value={bankPart}
                    placeholder="0"
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => {
                      setDone(null);
                      setBankPart(sanitiseAmount(event.target.value, decimals));
                    }}
                    className="mt-1 h-12 w-full rounded-xl bg-surface-sunken px-3 text-end text-lg font-semibold tabular-nums text-content outline-none ring-1 ring-transparent focus:ring-primary"
                  />
                </label>
                <div>
                  <span className="text-xs text-content-tertiary">
                    {t('machine.intakeCashLeg')}
                  </span>
                  <p className="mt-1 flex h-12 items-center justify-end rounded-xl bg-surface-sunken px-3 text-lg font-semibold tabular-nums text-content ltr-content">
                    {split ? formatScaled(split.cash.toString(), decimals) : '—'} {currency}
                  </p>
                </div>
              </div>
              {bankTooBig && (
                <p role="alert" className="text-sm text-danger-text">
                  {t('machine.intakeSplitTooBig')}
                </p>
              )}
            </div>
          )}
          </>
          )}
          {/* Part in other money, at its own price. */}
          {secondOn ? (
            <SecondCurrencyPanel
              currencies={config.currencies}
              remittanceCurrency={currency}
              currency={secondCurrency}
              onCurrency={chooseSecond}
              amount={secondAmount}
              onAmount={(raw) => {
                setDone(null);
                setSecondAmount(sanitiseAmount(raw, config.currencies.find((entry) => entry.code === secondCurrency)?.decimals ?? 2));
              }}
              price={secondPrice}
              onPrice={(raw) => {
                setDone(null);
                setSecondPrice(sanitiseAmount(raw, 6));
              }}
              byTransfer={secondByTransfer}
              onByTransfer={(next) => {
                setSecondByTransfer(next);
                setDone(null);
              }}
              channel={secondChannel}
              onChannel={setSecondChannel}
              channels={config.transferChannels}
              base={secondPair?.base ?? secondCurrency}
              quote={secondPair?.quote ?? currency}
              boardPrice={
                secondPair && boardPrice(secondCurrency, secondPair) !== null
                  ? `1 ${secondPair.base} = ${plainAmount(boardPrice(secondCurrency, secondPair)!)} ${secondPair.quote}`
                  : null
              }
              converted={secondValue > 0n ? formatScaled(secondValue.toString(), decimals) : null}
              rest={secondRest !== null ? formatScaled(secondRest.toString(), decimals) : null}
              tooMuch={secondTooMuch}
              profit={
                canSeeMargin && secondPair?.row && secondValue > 0n
                  ? (() => {
                      const kept = exchangeProfit(secondAmountValue, secondCurrency, secondPair, secondValue, decimals);
                      return { text: `${formatScaled(kept.toString(), decimals)} ${currency}`, negative: kept < 0n };
                    })()
                  : null
              }
              onClose={() => {
                setSecondOn(false);
                setSecondAmount('');
                setSecondPrice('');
                setSecondByTransfer(false);
                setDone(null);
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setSecondOn(true);
                chooseSecond(secondCurrency && secondCurrency !== currency ? secondCurrency : (config.currencies.find((entry) => entry.code !== currency)?.code ?? ''));
              }}
              disabled={config.currencies.length < 2}
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-primary-text hover:underline disabled:opacity-40"
            >
              <ArrowLeftRight className="size-3.5" />
              {t('remittance.second.add')}
            </button>
          )}
          {/* Paid more than one way: each line, and that they add up to the remittance. */}
          {paymentLines.length > 1 && grossValue > 0n && !secondTooMuch && (
            <PaymentSummary lines={paymentLines} total={formatScaled(grossValue.toString(), decimals)} currency={currency} />
          )}
        </div>
      )}

      {/* ============ Receiving: how the one collecting it is paid ============ */}
      {!outgoing && (
        <div className="rounded-2xl bg-surface p-3 ring-1 ring-border-subtle">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-content-secondary">
              {t('remittance.payoutTitle')}
            </span>
            <div dir="ltr" className="flex gap-1 rounded-full bg-surface-sunken p-1">
              {(['CASH', 'TRANSFER', 'SPLIT'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={payVia === option}
                  disabled={option !== 'CASH' && config.transferChannels.length === 0}
                  onClick={() => {
                    setPayVia(option);
                    setDone(null);
                  }}
                  className={cn(
                    'h-9 rounded-full px-3 text-sm font-medium transition-colors disabled:opacity-40 sm:px-4',
                    payVia === option
                      ? 'bg-surface text-content shadow-[var(--shadow-sm)]'
                      : 'text-content-tertiary hover:text-content-secondary',
                  )}
                >
                  {option === 'CASH'
                    ? t('machine.payoutCash')
                    : option === 'TRANSFER'
                      ? t('remittance.payoutTransfer')
                      : t('machine.payoutSplit')}
                </button>
              ))}
            </div>
          </div>
          {paysByTransfer && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-xs text-content-tertiary">
                  {t('remittance.payoutChannel')}
                </span>
                <select
                  value={payoutChannel}
                  onChange={(event) => setPayoutChannel(event.target.value)}
                  className="mt-1 h-12 w-full rounded-xl bg-surface-sunken px-3 text-base font-medium text-content outline-none ring-1 ring-transparent focus:ring-primary"
                >
                  {config.transferChannels.map((entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-content-tertiary">
                  {t('remittance.payoutAccount')}
                </span>
                <input
                  type="text"
                  dir="ltr"
                  autoComplete="off"
                  data-zoom-safe=""
                  value={payoutAccount}
                  onChange={(event) => setPayoutAccount(event.target.value)}
                  className="mt-1 h-12 w-full rounded-xl bg-surface-sunken px-3 text-base font-medium text-content outline-none ring-1 ring-transparent focus:ring-primary"
                />
              </label>
            </div>
          )}
          {!outgoing && payVia === 'SPLIT' && (
            <div className="mt-3 grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs text-content-tertiary">{t('remittance.payoutBankLeg')}</span>
                <input
                  type="text"
                  dir="ltr"
                  inputMode="decimal"
                  autoComplete="off"
                  data-zoom-safe=""
                  value={payoutPart}
                  placeholder="0"
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => {
                    setDone(null);
                    setPayoutPart(sanitiseAmount(event.target.value, decimals));
                  }}
                  className="mt-1 h-12 w-full rounded-xl bg-surface-sunken px-3 text-end text-lg font-semibold tabular-nums text-content outline-none ring-1 ring-transparent focus:ring-primary"
                />
              </label>
              <div>
                <span className="text-xs text-content-tertiary">{t('machine.payoutCashLeg')}</span>
                <p className="mt-1 flex h-12 items-center justify-end rounded-xl bg-surface-sunken px-3 text-lg font-semibold tabular-nums text-content ltr-content">
                  {payoutPartValue > 0n && payoutPartValue < netValue
                    ? formatScaled((netValue - payoutPartValue).toString(), decimals)
                    : '—'}{' '}
                  {currency}
                </p>
              </div>
            </div>
          )}
          {paysByTransfer && (
            <p className="mt-2 text-[0.6875rem] text-content-tertiary">
              {t('remittance.payoutTransferHint')}
            </p>
          )}
        </div>
      )}

      {/* ============ Receiving: the notice of the transfer, optional ============ */}
      {!outgoing && (
        <PhotoField
          label={t('remittance.notice')}
          attach={t('remittance.noticeAttach')}
          value={proof}
          onChange={setProof}
        />
      )}

      {/* ============ What goes with it: two photos, each optional ============ */}
      {outgoing && (
        <div className="grid gap-3 sm:grid-cols-2">
          <PhotoField
            label={t('remittance.proof')}
            attach={byTransfer ? t('remittance.proofAttachTransfer') : t('remittance.proofAttach')}
            value={proof}
            onChange={setProof}
          />
          <PhotoField
            label={t('remittance.beneficiaryDetails')}
            attach={t('remittance.beneficiaryAttach')}
            value={beneficiaryPhoto}
            onChange={(photo) => {
              setBeneficiaryPhoto(photo);
              if (!photo) {
                setBeneficiaryRead('idle');
                return;
              }
              /*
               * Read for the beneficiary's number, and their name, the moment it
               * is attached: written in for the teller to check — never over a
               * number they typed themselves, and only into an empty name.
               */
              const turn = ++readTurn.current;
              setBeneficiaryRead('reading');
              api
                .post<{ available: boolean; number: string | null; name: string | null }>(
                  '/api/remittance/read-beneficiary',
                  { photo },
                )
                .then((read) => {
                  if (turn !== readTurn.current) return;
                  if (!read.available) return setBeneficiaryRead('idle');
                  if (read.number) {
                    const number = read.number;
                    setCounterpartyPhone((current) =>
                      !current.trim() || current === readNumber.current ? number : current,
                    );
                    readNumber.current = number;
                  }
                  if (read.name) setCounterpartyName((current) => current.trim() || read.name!);
                  setBeneficiaryRead(read.number ? 'filled' : 'none');
                })
                .catch(() => turn === readTurn.current && setBeneficiaryRead('none'));
            }}
          />
        </div>
      )}

      {done && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-success-subtle px-4 py-3 ring-1 ring-success-border">
          <span className="flex items-center gap-2 text-sm text-content">
            <span className="flex size-6 items-center justify-center rounded-full bg-success">
              <Check className="size-4 text-white" />
            </span>
            {t('remittance.recorded')}
            <span className="font-mono ltr-content">{done.reference}</span>
          </span>
          {permissions.includes('exchange.receipt.print') && (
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

      {/*
        Sending: who it is for. Received, only the one collecting it is asked
        for, below; who sent it from abroad is the notice's business.
      */}
      {outgoing && (
        <div className="rounded-2xl bg-surface p-4 ring-1 ring-border-subtle">
          <p className="mb-3 text-sm font-medium text-content">{t('remittance.beneficiary')}</p>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('remittance.name')}>
              {(props) => (
                <Input
                  {...props}
                  value={counterpartyName}
                  onChange={(event) => setCounterpartyName(event.target.value)}
                />
              )}
            </Field>
            <Field
              label={t('remittance.beneficiaryNumber')}
              required={byTransfer}
            >
              {(props) => (
                <>
                  <span className="relative block">
                    <Input
                      {...props}
                      dir="ltr"
                      inputMode="tel"
                      value={counterpartyPhone}
                      onChange={(event) => setCounterpartyPhone(event.target.value)}
                      className={cn(
                        beneficiaryRead === 'filled' &&
                          counterpartyPhone === readNumber.current &&
                          'bg-success-subtle/40 ring-2 ring-success/60',
                        beneficiaryRead === 'reading' && 'animate-pulse',
                      )}
                    />
                    {beneficiaryRead === 'reading' && (
                      <Loader2 className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-primary" />
                    )}
                  </span>
                  {beneficiaryRead === 'reading' && (
                    <span className="mt-1 flex items-center gap-1 text-[11px] font-medium text-primary-text">
                      <ScanLine className="size-3.5" />
                      {t('remittance.beneficiaryReading')}
                    </span>
                  )}
                  {beneficiaryRead === 'filled' && counterpartyPhone === readNumber.current && (
                    <span className="mt-1 flex items-center gap-1 text-[11px] font-medium text-success-text">
                      <CheckCircle2 className="size-3.5" />
                      {t('remittance.beneficiaryReadDone')}
                    </span>
                  )}
                  {beneficiaryRead === 'none' && !counterpartyPhone.trim() && (
                    <span className="mt-1 block text-[11px] text-content-tertiary">{t('remittance.beneficiaryReadNone')}</span>
                  )}
                </>
              )}
            </Field>

            <Field label={t('common.notes')} className="sm:col-span-2">
              {(props) => (
                <Input
                  {...props}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                />
              )}
            </Field>
          </div>
        </div>
      )}

      {/*
        Receiving: who the money is counted out to here. Often not the sender,
        who is abroad; the identity card is the one the teller looked at.
      */}
      {!outgoing && (
        <div className="rounded-2xl bg-surface p-4 ring-1 ring-border-subtle">
          <p className="mb-3 text-sm font-medium text-content">{t('remittance.recipient')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('remittance.name')} required>
              {(props) => (
                <Input
                  {...props}
                  value={recipientName}
                  onChange={(event) => setRecipientName(event.target.value)}
                />
              )}
            </Field>
            <Field label={t('remittance.phone')} required={paysByTransfer}>
              {(props) => (
                <Input
                  {...props}
                  dir="ltr"
                  inputMode="tel"
                  value={recipientPhone}
                  onChange={(event) => setRecipientPhone(event.target.value)}
                />
              )}
            </Field>
            <Field label={t('remittance.recipientIdNumber')} className="sm:col-span-2">
              {(props) => (
                <Input
                  {...props}
                  dir="ltr"
                  inputMode="numeric"
                  value={recipientIdNumber}
                  onChange={(event) => setRecipientIdNumber(event.target.value)}
                />
              )}
            </Field>
            <Field label={t('common.notes')} className="sm:col-span-2">
              {(props) => (
                <Input
                  {...props}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                />
              )}
            </Field>
          </div>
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
        {outgoing ? t('remittance.send') : t('remittance.receive')}
      </button>
      {missing && missing !== 'gross' && !posting && (
        <p role="status" className="-mt-2 text-center text-sm text-warning-text">
          {t(`remittance.missing.${missing}`)}
        </p>
      )}

      <button
        type="button"
        onClick={reset}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm text-content-tertiary transition-colors hover:bg-surface-sunken hover:text-content-secondary"
      >
        <RotateCcw className="size-4" />
        {t('machine.clear')}
      </button>

    </form>

      {outgoing && <UnpricedRemittances refresh={done?.id ?? null} />}

      {/* The price list, under the form it feeds, for whoever manages prices. */}
      {canPrice && config.destinations.length > 0 && (
        <RemittancePrices
          prices={config.prices}
          destinations={config.destinations}
          currencies={config.currencies.map((entry) => entry.code)}
        />
      )}
    </div>
  );
}

/**
 * Only writing down what was taken for remittances: what was typed is what is
 * recorded, with no destination, no price list and no message to the group.
 */
function QuickRemittance({ currencies }: { currencies: Config['currencies'] }) {
  const { t, ln } = useLocale();
  const router = useRouter();
  const toast = useToast();

  const [currency, setCurrency] = useState(currencies[0]?.code ?? 'ILS');
  const [received, setReceived] = useState('');
  const [cost, setCost] = useState('');
  const [note, setNote] = useState('');
  const [posting, setPosting] = useState(false);
  const receivedRef = useRef<HTMLInputElement>(null);

  const decimals = currencies.find((entry) => entry.code === currency)?.decimals ?? 2;
  const receivedValue = scaleAmount(received);
  const costValue = scaleAmount(cost);
  const belowCost = costValue > receivedValue && receivedValue > 0n;

  const blank = () => {
    setReceived('');
    setCost('');
    setNote('');
  };
  const draft = useDraft({
    form: 'remittance-quick',
    values: { currency, received, cost, note },
    empty: ![received, cost, note].some((text) => text.trim()),
    sending: posting,
    restore: (kept) => {
      if (currencies.some((entry) => entry.code === kept.currency)) {
        setCurrency(kept.currency!);
        setReceived(kept.received ?? '');
        setCost(kept.cost ?? '');
      }
      setNote(kept.note ?? '');
    },
  });

  const submit = async () => {
    if (receivedValue <= 0n || costValue <= 0n || belowCost) return;
    setPosting(true);
    try {
      const result = await api.post<{ reference: string }>('/api/exchange/remittance/quick', {
        currency,
        received: unscale(receivedValue),
        cost: unscale(costValue),
        notes: note.trim() || null,
      });
      toast.success(t('remittance.recorded'), result.reference);
      draft.clear();
      blank();
      receivedRef.current?.focus();
      router.refresh();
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

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="space-y-4"
    >
      <DraftNotice
        restored={draft.restored}
        onClear={() => {
          draft.clear();
          blank();
        }}
      />

      <label className="block rounded-2xl bg-surface p-4 ring-1 ring-border-subtle">
        <span className="text-xs text-content-tertiary">{t('remittance.currency')}</span>
        <select
          value={currency}
          onChange={(event) => setCurrency(event.target.value)}
          className="mt-1 h-12 w-full rounded-xl bg-surface-sunken px-3 text-base font-medium text-content outline-none ring-1 ring-transparent focus:ring-primary"
        >
          {currencies.map((entry) => (
            <option key={entry.code} value={entry.code}>
              {entry.code} — {ln(entry as unknown as Record<string, unknown>, 'name')}
            </option>
          ))}
        </select>
      </label>

      <section className="space-y-2 rounded-3xl bg-surface p-2 shadow-[var(--shadow-lg)] ring-1 ring-border-subtle">
        <AmountRow
          label={t('remittance.quickReceived')}
          hint={t('remittance.quickReceivedHint')}
          code={currency}
          decimals={decimals}
          value={received}
          onType={(raw) => setReceived(sanitiseAmount(raw, decimals))}
          inputRef={receivedRef}
          hero
        />
        <AmountRow
          label={t('remittance.correspondentCharges')}
          hint={t('remittance.correspondentChargesHint')}
          code={currency}
          decimals={decimals}
          value={cost}
          onType={(raw) => setCost(sanitiseAmount(raw, decimals))}
        />
      </section>

      {belowCost && (
        <p role="alert" className="text-sm text-danger-text">
          {t('errors.remittanceBelowCost')}
        </p>
      )}

      <div className="rounded-2xl bg-surface p-4 ring-1 ring-border-subtle">
        <Field label={t('common.notes')}>
          {(props) => (
            <Input
              {...props}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>
      </div>

      <button
        type="submit"
        disabled={receivedValue <= 0n || costValue <= 0n || belowCost || posting}
        className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-base font-semibold text-white shadow-[var(--shadow-md)] transition-all duration-150 hover:bg-primary-hover active:scale-[0.98] disabled:opacity-40 disabled:shadow-none disabled:active:scale-100"
      >
        {posting ? <Loader2 className="size-5 animate-spin" /> : <Check className="size-5" />}
        {t('remittance.quickRecord')}
      </button>
    </form>
  );
}

/**
 * One of the two figures.
 *
 * Same shape as the exchange card's rows on purpose — the same hands use both
 * screens — but with the currency as a fixed pill rather than a picker, because
 * a remittance has one currency and offering to change it on each line would
 * invite a mismatch the server would only refuse.
 */
function AmountRow({
  label,
  hint,
  code,
  decimals,
  value,
  onType,
  inputRef,
  hero,
}: {
  label: string;
  hint: string;
  code: string;
  decimals: number;
  value: string;
  onType: (raw: string) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  hero?: boolean;
}) {
  const zero = (0).toFixed(decimals);

  return (
    <div className={cn('rounded-[1.35rem] bg-surface-sunken px-5', hero ? 'py-5' : 'py-4')}>
      <span className="text-xs font-medium text-content-secondary">{label}</span>
      <p className="text-[0.6875rem] text-content-tertiary">{hint}</p>

      <div className="mt-2 flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface text-sm font-semibold text-content-secondary shadow-[var(--shadow-sm)] ring-1 ring-border-subtle">
          {code}
        </span>

        <input
          ref={inputRef}
          type="text"
          dir="ltr"
          inputMode="decimal"
          autoComplete="off"
          data-zoom-safe=""
          aria-label={label}
          value={value}
          placeholder={zero}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => onType(event.target.value)}
          className={cn(
            'min-w-0 flex-1 bg-transparent text-end tabular-nums tracking-tight outline-none',
            'placeholder:text-content-tertiary',
            hero ? 'text-3xl font-bold text-content sm:text-4xl' : 'text-2xl font-semibold text-content sm:text-3xl',
          )}
        />
      </div>
    </div>
  );
}

/** Keeps only what an amount can be, at the currency's own precision. */
function sanitiseAmount(raw: string, limit: number): string {
  const cleaned = normalizeDigits(raw)
    .replace(/[,٫٬]/g, '.')
    .replace(/[^\d.]/g, '');

  const [whole = '', ...rest] = cleaned.split('.');
  const hasPoint = rest.length > 0 && limit > 0;
  const fraction = rest.join('').slice(0, limit);

  const next = hasPoint ? `${whole}.${fraction}` : whole;
  return next.replace(/^0+(?=\d)/, '');
}

/**
 * A typed decimal, as the scaled integer the rest of the system uses.
 *
 * Parsed digit by digit rather than through `Number`: a float cannot hold
 * 1234567.89 exactly, and the error lands in the fraction — which is the part
 * the margin is measured in.
 */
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

/** The inverse, for putting an amount back on the wire. */

/** A scaled amount as plain digits for a field: 1020, or 1020.5. */
function plainAmount(value: bigint): string {
  const digits = value.toString().padStart(9, '0');
  const fraction = digits.slice(-8).replace(/0+$/, '');
  return `${digits.slice(0, -8)}${fraction ? `.${fraction}` : ''}`;
}

function unscale(value: bigint): string {
  const digits = value.toString().padStart(9, '0');
  return `${digits.slice(0, -8)}.${digits.slice(-8)}`;
}

/** Renders a 1e8-scaled string at a currency's own precision. */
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
