import 'server-only';
import { prisma, type DbClient } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { divideRounded, MONEY_FACTOR, wholeAmount, toDecimalString } from '@/core/money/money';
import type { Locale } from '@/i18n/config';
import * as settings from '@/modules/settings/settings.service';
import * as audit from '@/modules/audit/audit.service';
import type { Actor } from './transaction.service';
import { isReceivedRemittance, isSentRemittance, MACHINE_TYPES } from './transaction-types';
import { PERCENT_CURRENCY, percentOfRate } from '@/modules/usdt/sale-sums';

/**
 * A transaction as a message a person can send.
 *
 * ## Why the office needs this at all
 *
 * The receipt is paper. Half the customers who ask for one are not standing at
 * the counter any more — they telephone an hour later, or the money was for a
 * son abroad, or an office in another town wants confirmation that a remittance
 * was actually recorded. Until now the answer was to print a second copy and
 * photograph it, which is how a receipt ends up in a camera roll with a thumb
 * across the reference.
 *
 * ## Why the text is composed here and not on the screen
 *
 * Four screens can record a transaction and each already knows how to display
 * one, so each could compose its own message. Then the exchange message and the
 * remittance message drift apart, one of them keeps saying "rate" after the
 * wording changed, and — the real risk — one of them one day includes the
 * margin, because the margin is right there in the component's props.
 *
 * Composed once, from the database, with the margin unreachable: this module
 * never selects it.
 *
 * ## What it does not say
 *
 * The office's cost, its spread, its own note on the deal, the customer's
 * identity document. A note is written by a teller for the office — "من أبو
 * محمد", "يستلمها بكرا" — and reads very differently once it is in the hands of
 * the person it describes.
 *
 * ## Plain text, deliberately
 *
 * It is going into WhatsApp. No markdown, no labels — the number, the amount,
 * the channel and the name, a blank line between each, which is how the office
 * already writes these by hand.
 */

/**
 * The currency as the office says it. The catalogue's "شيكل إسرائيلي" is right
 * on a report and wrong in a message, where it is only ever "شيكل".
 */
const SHORT_AR: Record<string, string> = {
  ILS: 'شيكل',
  USD: 'دولار',
  JOD: 'دينار',
  USDT: 'USDT',
};

/** What the button needs: the words, and who to send them to. */
export interface Shareable {
  reference: string;
  /** What kind of deal it was, for whoever needs to say so beside the text. */
  type: string;
  /** Whether any of it is handed over by transfer rather than across the counter. */
  bankPayout: boolean;
  /** Paid in part, or whole, by a transfer into the office's account. */
  bankIntake?: boolean;
  /** The letterhead of the PDF. Not in the message: the message is the deal. */
  companyName: string;
  text: string;
  /** The customer's number, when the transaction carries one. */
  phone: string | null;
  /** A remittance paid in notes has no proof to show: the bot says what was taken instead. */
  cashNote?: string | null;
  /**
   * The part a second group acts on, when the deal has one: a remittance's number
   * and sum, a sale's coins and where they go. Nothing of what the customer paid.
   */
  copyText?: string | null;
  /** Said after the kind in the bot's reply to the message: the coins of a USDT receipt. */
  kindDetail?: string | null;
  /** The deal in full, labelled line by line, for the group it is announced in. Null unless asked. */
  detailText?: string | null;
}

/**
 * A transaction, written out.
 *
 * Only a posted or promised one. A draft is not a fact yet, and a reversed one
 * is a fact that stopped being true — sending either would be the office
 * telling someone something it does not itself believe.
 */
/** Everything a message is written from, and nothing it must not say. */
const SHARE_SELECT = {
  id: true,
  reference: true,
  type: true,
  status: true,
  fromCurrency: true,
  fromAmount: true,
  deliveredAmount: true,
  deliveredUnit: true,
  mergedParts: true,
  rate: true,
  toCurrency: true,
  toAmount: true,
  payoutBankAmount: true,
  payoutBankChannel: true,
  payoutAccount: true,
  payoutAddress: true,
  intakeBrokerAmount: true,
  intakeBankChannel: true,
  counterpartyName: true,
  counterpartyPhone: true,
  notes: true,
  recipientName: true,
  recipientPhone: true,
  customer: { select: { fullNameAr: true, fullNameEn: true, phone: true } },
  payoutWallet: { select: { network: true } },
  createdAt: true,
  branch: { select: { nameAr: true, nameEn: true } },
  createdBy: { select: { fullNameAr: true, fullNameEn: true } },
} as const;

type ShareRow = {
  reference?: string;
  status?: string;
  type: string;
  fromCurrency: string;
  fromAmount: bigint;
  deliveredAmount: bigint | null;
  deliveredUnit: string | null;
  mergedParts?: string | null;
  rate: bigint;
  toCurrency: string;
  toAmount: bigint;
  payoutBankAmount: bigint;
  payoutBankChannel: string | null;
  payoutAccount: string | null;
  payoutAddress: string | null;
  intakeBrokerAmount: bigint;
  intakeBankChannel: string | null;
  counterpartyName: string | null;
  counterpartyPhone: string | null;
  /** The destination first, then anything the teller noted. */
  notes?: string | null;
  /** Who collects an incoming remittance here. */
  recipientName?: string | null;
  recipientPhone?: string | null;
  customer: { fullNameAr: string; fullNameEn: string; phone: string | null } | null;
  payoutWallet: { network: string } | null;
  createdAt?: Date;
  branch?: { nameAr: string; nameEn: string } | null;
  createdBy?: { fullNameAr: string; fullNameEn: string } | null;
};

/**
 * How a remittance sent was paid for, in one line for the group: the line a cash
 * one opens with, and what replaces it once the payment is put right.
 */
export async function intakeNote(id: string, db: DbClient = prisma): Promise<string | null> {
  const row = await db.transaction.findUnique({
    where: { id },
    select: {
      fromCurrency: true,
      fromAmount: true,
      intakeCashAmount: true,
      intakeBrokerAmount: true,
      intakeBankChannel: true,
    },
  });
  if (!row) return null;
  const unit = (await unitsFor([row.fromCurrency], 'ar', db)).get(row.fromCurrency)!;
  const total = `${wholeAmount(row.fromAmount)} ${unit}`;
  const bank = row.intakeBrokerAmount;
  if (bank <= 0n) return `استلمت ${total} نقدي`;
  const into = row.intakeBankChannel ? ` — ${row.intakeBankChannel}` : '';
  const cash = row.fromAmount - bank;
  return cash > 0n
    ? `استلمت ${total}: تحويل ${wholeAmount(bank)}${into} + نقدي ${wholeAmount(cash)}`
    : `استلمت ${total} تحويل${into}`;
}

/** The currency as the message says it, for each code the rows use. */
async function unitsFor(
  codes: string[],
  locale: Locale,
  db: DbClient,
): Promise<Map<string, string>> {
  const rows = await db.currency.findMany({
    where: { code: { in: [...new Set(codes)] } },
    select: { code: true, nameAr: true, nameEn: true },
  });
  const named = new Map(rows.map((row) => [row.code, locale === 'ar' ? row.nameAr : row.nameEn]));
  return new Map(
    [...new Set(codes)].map((code) => [
      code,
      (locale === 'ar' ? SHORT_AR[code] : undefined) ?? named.get(code) ?? code,
    ]),
  );
}

/**
 * One transaction, the way the office writes it on WhatsApp:
 *
 *     الرقم
 *     الاسم
 *     اسم المحفظة أو البنك
 *     المبلغ
 *
 * The number is the account the money goes to when one was recorded — the line
 * the person making the transfer acts on — and the customer's phone otherwise.
 * The amount is what reaches them: the transferred part of a split, since the
 * cash taken at the counter is not the transfer's business; whole amounts lose
 * their ".00", because "320 شيكل" is how the office writes it. Each line only
 * when the transaction has it — a blank where a field is missing reads as
 * something left out.
 *
 * The address of a USDT withdrawal follows, when there is one: it is the one
 * part nobody can correct afterwards, and a customer who reads it back has
 * saved everybody.
 */
/** How a received remittance is paid out: in notes, by transfer and where, or both. */
function paidAs(transaction: ShareRow, ar: boolean, unit: string): string {
  const figure = (value: bigint) => `${toDecimalString(value, 2).replace(/\.00$/, '')} ${unit}`;
  const bank = transaction.payoutBankAmount;
  if (bank <= 0n) return ar ? 'الدفع: نقدي' : 'Paid: cash';
  const where = [transaction.payoutBankChannel, transaction.payoutAccount]
    .filter(Boolean)
    .join(' ');
  const cash = transaction.toAmount - bank;
  const how =
    cash > 0n
      ? ar
        ? `مزدوج: تحويل ${figure(bank)} + نقدي ${figure(cash)}`
        : `Split: transfer ${figure(bank)} + cash ${figure(cash)}`
      : ar
        ? 'تحويل'
        : 'Transfer';
  return `${ar ? 'الدفع' : 'Paid'}: ${how}${where ? ` — ${where}` : ''}`;
}

function composeLines(
  transaction: ShareRow,
  locale: Locale,
  unit: string,
  payUnit?: string,
  /** Only what is paid by transfer: nothing said of a part paid in notes. */
  bankOnly = false,
): string[] {
  const phone = transaction.customer?.phone ?? transaction.counterpartyPhone ?? null;
  const who = transaction.customer
    ? locale === 'ar'
      ? transaction.customer.fullNameAr
      : transaction.customer.fullNameEn
    : transaction.counterpartyName;

  /*
   * A remittance sent is the number and what reaches them, in what it reaches them
   * in, the way the office writes one. Without that sum, what the customer paid.
   */
  /*
   * A remittance received says who sent it, from where, what they paid there in
   * their own money, and what is owed here — the two sums labelled, since they
   * are in different money and either could be read as the other.
   */
  if (isReceivedRemittance(transaction.type) && !bankOnly) {
    const ar = locale === 'ar';
    const from = transaction.notes?.split(' — ')[0]?.trim() || null;
    const sent = transaction.deliveredAmount
      ? `${toDecimalString(transaction.deliveredAmount, 2).replace(/\.00$/, '')} ${transaction.deliveredUnit ?? ''}`.trim()
      : null;
    const due = `${toDecimalString(transaction.toAmount, 2).replace(/\.00$/, '')} ${unit}`;
    return [
      phone,
      who,
      from ? `${ar ? 'من' : 'From'}: ${from}` : null,
      sent ? `${ar ? 'المبلغ المرسل' : 'Sent'}: ${sent}` : null,
      `${ar ? 'المستحق' : 'Due'}: ${due}`,
      // Who collects it here, when written down: often not the sender, who is abroad.
      transaction.recipientName
        ? `${ar ? 'المستلم' : 'Recipient'}: ${transaction.recipientName}`
        : null,
      transaction.recipientPhone,
      paidAs(transaction, ar, unit),
    ].filter((line): line is string => Boolean(line?.trim()));
  }

  /*
   * Drawn from the withdrawal machine and exchanged: the group reads what came
   * out of the machine, what it was exchanged for, and how the customer took it.
   * The photo of the withdrawal goes with these words.
   */
  if (transaction.type === 'ATM_EXCHANGE' && !bankOnly) {
    const ar = locale === 'ar';
    const sum = (value: bigint, of: string | undefined) => `${toDecimalString(value, 2).replace(/\.00$/, '')} ${of ?? ''}`.trim();
    return [
      ar ? '🏧 سحب من الماكينة' : '🏧 Machine withdrawal',
      phone,
      who,
      `${ar ? 'المسحوب' : 'Withdrawn'}: ${sum(transaction.fromAmount, payUnit)}`,
      `${ar ? 'المصرّف' : 'Exchanged'}: ${sum(transaction.toAmount, unit)}`,
      // How the customer took it: «التسليم», as an exchange says it, not what they paid.
      paidAs(transaction, ar, unit).replace(/^الدفع/, 'التسليم').replace(/^Paid/, 'Handed over'),
    ].filter((line): line is string => Boolean(line?.trim()));
  }

  if (isSentRemittance(transaction.type)) {
    const sum = transaction.deliveredAmount
      ? `${toDecimalString(transaction.deliveredAmount, 2).replace(/\.00$/, '')} ${transaction.deliveredUnit ?? ''}`
      : `${wholeAmount(transaction.fromAmount)} ${unit}`;
    // Through PayPal, said first: whoever sends it does so from the PayPal account.
    return [
      transaction.type === 'PAYPAL_OUT' ? (locale === 'ar' ? 'باي بال' : 'PayPal') : null,
      phone,
      sum.trim(),
    ].filter((line): line is string => Boolean(line?.trim()));
  }

  /*
   * Coins sold have nowhere to send and two sums to tell apart, so this one says
   * what each is: the coins, the customer's price, and what they paid and how.
   */
  if (transaction.type === 'USDT_SALE') {
    // From the deal's rate rather than its two sums: the coins are rounded, the price is not.
    const perCoin = divideRounded(MONEY_FACTOR * MONEY_FACTOR, transaction.rate);
    const price = toDecimalString(divideRounded(perCoin, 10_000n) * 10_000n, 4).replace(
      /\.?0+$/,
      '',
    );
    // Dollars are sold by a percentage: the message says that, not a price.
    const priceLine =
      transaction.fromCurrency === PERCENT_CURRENCY
        ? `${locale === 'ar' ? 'النسبة' : 'Percentage'}: ${toDecimalString(
            divideRounded(percentOfRate(transaction.rate), 1_000_000n) * 1_000_000n,
            2,
          ).replace(/\.?0+$/, '')}%`
        : `${locale === 'ar' ? 'سعر السحب' : 'Price'}: ${price}`;
    return [
      phone,
      who,
      `${toDecimalString(transaction.toAmount, 2).replace(/\.00$/, '')} ${unit}`,
      priceLine,
      `${wholeAmount(transaction.fromAmount)} ${payUnit}`,
      transaction.intakeBankChannel || (locale === 'ar' ? 'نقدي' : 'Cash'),
      transaction.payoutAddress,
    ].filter((line): line is string => Boolean(line?.trim()));
  }

  /*
   * The figure the message is about. An outgoing remittance says what the
   * customer paid: its other figure is what the correspondent charges the office,
   * which is the office's own business. One currency on both sides, so the unit
   * holds either way.
   */
  const paid =
    transaction.type === 'REMITTANCE_OUT'
      ? transaction.fromAmount
      : transaction.payoutBankAmount > 0n
        ? transaction.payoutBankAmount
        : transaction.toAmount;
  const figureOf = (value: bigint) =>
    transaction.toCurrency === 'USDT'
      ? toDecimalString(value, 2).replace(/\.00$/, '')
      : wholeAmount(value).toString();
  const amount = figureOf(paid);

  /*
   * USDT bought and paid part each: the group pays the transfer, and is told the
   * rest went across the counter so the two are not read as the whole.
   */
  const cashPart = transaction.toAmount - transaction.payoutBankAmount;
  const split =
    !bankOnly &&
    transaction.type === 'USDT_RECEIVE' &&
    transaction.payoutBankAmount > 0n &&
    cashPart > 0n
      ? locale === 'ar'
        ? `مزدوج: بنكي ${figureOf(transaction.payoutBankAmount)} + نقدي ${figureOf(cashPart)}`
        : `Split: bank ${figureOf(transaction.payoutBankAmount)} + cash ${figureOf(cashPart)}`
      : null;

  // A received remittance is paid to who collects it, not to who sent it.
  const incoming = isReceivedRemittance(transaction.type);
  // A top-up drawn from the withdrawal machine: the slip sent with it is checked against this sum.
  const drawn =
    !bankOnly && transaction.type === 'WALLET_TOPUP' && transaction.intakeBrokerAmount > 0n
      ? `${locale === 'ar' ? '🏧 سحب من الماكينة' : '🏧 Machine withdrawal'}: ${figureOf(transaction.intakeBrokerAmount)} ${payUnit ?? unit}`
      : null;
  return [
    transaction.payoutAccount?.trim() || (incoming ? transaction.recipientPhone : phone),
    incoming ? transaction.recipientName : who,
    transaction.payoutBankChannel,
    `${amount} ${unit}`,
    transaction.payoutAddress
      ? transaction.payoutWallet
        ? `${transaction.payoutAddress} (${transaction.payoutWallet.network})`
        : transaction.payoutAddress
      : null,
    split,
    drawn,
  ].filter((line): line is string => Boolean(line?.trim()));
}

export async function shareable(
  id: string,
  locale: Locale,
  db: DbClient = prisma,
): Promise<Shareable> {
  const transaction = await db.transaction.findUnique({ where: { id }, select: SHARE_SELECT });

  if (!transaction) throw errors.notFound('Transaction', id);
  if (transaction.status !== 'POSTED' && transaction.status !== 'PENDING_TRANSFER') {
    throw errors.precondition('Only a posted transaction can be shared', 'errors.notShareable');
  }

  const [company, units] = await Promise.all([
    settings.getString(locale === 'ar' ? 'company.name.ar' : 'company.name.en', db),
    unitsFor(
      // What the customer paid in is named too when it is said: a sale's, and an exchange paid in by transfer.
      transaction.type === 'USDT_SALE' || transaction.type === 'ATM_EXCHANGE' || transaction.intakeBrokerAmount > 0n
        ? [transaction.toCurrency, transaction.fromCurrency]
        : [transaction.toCurrency],
      locale,
      db,
    ),
  ]);

  const lines = composeLines(
    transaction,
    locale,
    units.get(transaction.toCurrency)!,
    units.get(transaction.fromCurrency),
  );

  return {
    reference: transaction.reference,
    type: transaction.type,
    bankPayout: transaction.payoutBankAmount > 0n,
    bankIntake: transaction.intakeBrokerAmount > 0n,
    companyName: company ?? '',
    // A blank line between each, the way the office types them.
    text: lines.join('\n\n'),
    phone: transaction.customer?.phone ?? transaction.counterpartyPhone ?? null,
    cashNote:
      isSentRemittance(transaction.type) && !transaction.intakeBrokerAmount
        ? locale === 'ar'
          ? `استلمت ${wholeAmount(transaction.fromAmount)} ${units.get(transaction.toCurrency)} نقدي`
          : `Received ${wholeAmount(transaction.fromAmount)} ${units.get(transaction.toCurrency)} in cash`
        : null,
    kindDetail:
      transaction.type === 'USDT_RECEIVE' || transaction.type === 'USDT_GOLD'
        ? [
            `${toDecimalString(transaction.fromAmount, 2).replace(/\.00$/, '')} USDT`,
            transaction.mergedParts ? `(${transaction.mergedParts})` : null,
          ]
            .filter(Boolean)
            .join(' ')
        : null,
    copyText:
      isSentRemittance(transaction.type)
        ? lines.join('\n\n')
        : transaction.type === 'USDT_SALE'
          ? [
              `${toDecimalString(transaction.toAmount, 2).replace(/\.00$/, '')} USDT`,
              transaction.payoutAddress,
            ]
              .filter((line): line is string => Boolean(line?.trim()))
              .join('\n\n')
          : BANK_COPIED.includes(transaction.type) && transaction.payoutBankAmount > 0n
            ? composeLines(
                transaction,
                locale,
                units.get(transaction.toCurrency)!,
                units.get(transaction.fromCurrency),
                true,
              ).join('\n\n')
            : transaction.type === 'EXCHANGE' && transaction.intakeBrokerAmount > 0n
              ? intakeCopy(transaction, locale, units.get(transaction.fromCurrency) ?? transaction.fromCurrency)
              : null,
    detailText:
      DETAILED_KIND[transaction.type] && (await settings.getBoolean('whatsapp.dealDetailed', db))
        ? detailedDeal(transaction, locale, company ?? '')
        : null,
  };
}

/** The kinds the group is sent in full, and the name each is given at the top. */
const DETAILED_KIND: Record<string, { ar: string; en: string }> = {
  EXCHANGE: { ar: 'تصريف عملة', en: 'Currency Exchange' },
  ATM_EXCHANGE: { ar: 'سحب ماكينة وتصريف', en: 'Machine withdrawal exchanged' },
  WALLET_CASHOUT: { ar: 'سحب من محفظة', en: 'Wallet Cash-out' },
  USDT_RECEIVE: { ar: 'استلام USDT', en: 'USDT Received' },
  USDT_GOLD: { ar: 'اعتماد لقسم الذهب — استلام USDT مقابل شراء ذهب', en: 'USDT for gold — credited to the gold section' },
};

const STATUS_WORDS: Record<string, { ar: string; en: string }> = {
  POSTED: { ar: 'مرحّلة', en: 'Posted' },
  PENDING_TRANSFER: { ar: 'بانتظار التحويل', en: 'Awaiting transfer' },
};

/**
 * A deal for its group, written like its receipt: the office, the kind, the
 * reference and where it stands; what was taken, the price and what was handed
 * over; when, where and by whom; and where the transfer goes. Paid part by
 * transfer and part in notes, it says each, so the transfer is not read as the
 * whole.
 */
function detailedDeal(transaction: ShareRow, locale: Locale, company: string): string {
  const ar = locale === 'ar';
  const phone = transaction.customer?.phone ?? transaction.counterpartyPhone ?? null;
  const who = transaction.customer
    ? ar
      ? transaction.customer.fullNameAr
      : transaction.customer.fullNameEn
    : transaction.counterpartyName;
  const money = (value: bigint, currency: string) => `${currency} ${toDecimalString(value, 2)}`;
  const bank = transaction.payoutBankAmount;
  const cash = transaction.toAmount - bank;
  const kind = DETAILED_KIND[transaction.type];
  const status = STATUS_WORDS[transaction.status ?? ''];
  // One currency on both sides has no price: what it costs is a fee, not a rate.
  const rate =
    transaction.rate > 0n && transaction.fromCurrency !== transaction.toCurrency
      ? `1 ${transaction.fromCurrency} = ${toDecimalString(transaction.rate, 4)} ${transaction.toCurrency}`
      : null;
  // The day and the hour apart, joined the way the receipt writes them: «14 نوفمبر 2026، 15:43».
  const when = transaction.createdAt
    ? [
        new Intl.DateTimeFormat(ar ? 'ar-u-nu-latn' : 'en-GB', {
          timeZone: 'Asia/Hebron',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        }).format(transaction.createdAt),
        new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Hebron',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(transaction.createdAt),
      ].join(ar ? '، ' : ', ')
    : null;

  const line = (labelAr: string, labelEn: string, value: string | null | undefined) =>
    value?.trim() ? `${ar ? labelAr : labelEn}: ${value.trim()}` : null;
  const block = (...lines: (string | null | undefined)[]) =>
    lines.filter((entry): entry is string => Boolean(entry?.trim())).join('\n');

  return [
    block(company),
    block(
      kind ? (ar ? kind.ar : kind.en) : null,
      line('الرقم المرجعي', 'Reference', transaction.reference),
      status ? (ar ? status.ar : status.en) : null,
    ),
    block(
      line('المستلم', 'Received', money(transaction.fromAmount, transaction.fromCurrency)),
      transaction.type === 'ATM_EXCHANGE' ? line('مصدره', 'From', ar ? 'سحب من الماكينة' : 'Machine withdrawal') : null,
      transaction.intakeBrokerAmount > 0n
        ? line(
            'استلام بنكي',
            'Received by transfer',
            `${money(transaction.intakeBrokerAmount, transaction.fromCurrency)}${transaction.intakeBankChannel ? ` — ${transaction.intakeBankChannel}` : ''}`,
          )
        : null,
      transaction.intakeBrokerAmount > 0n && transaction.intakeBrokerAmount < transaction.fromAmount
        ? line('استلام نقدي', 'Received in cash', money(transaction.fromAmount - transaction.intakeBrokerAmount, transaction.fromCurrency))
        : null,
      line('السعر', 'Rate', rate),
      line('المسلّم', 'Delivered', money(transaction.toAmount, transaction.toCurrency)),
      bank > 0n && cash > 0n
        ? line('بنكي', 'By transfer', money(bank, transaction.toCurrency))
        : null,
      bank > 0n && cash > 0n ? line('نقدي', 'In cash', money(cash, transaction.toCurrency)) : null,
      bank === 0n
        ? line(
            'التسليم',
            'Paid',
            transaction.type === 'USDT_GOLD'
              ? ar
                ? 'اعتماد لحساب قسم الذهب'
                : 'Credited to the gold section'
              : ar
                ? 'نقدي'
                : 'In cash',
          )
        : null,
    ),
    block(
      line('التاريخ', 'Date', when),
      line('الفرع', 'Branch', ar ? transaction.branch?.nameAr : transaction.branch?.nameEn),
      line('العميل', 'Customer', who),
      line(
        'الموظف',
        'Teller',
        ar ? transaction.createdBy?.fullNameAr : transaction.createdBy?.fullNameEn,
      ),
    ),
    bank > 0n
      ? block(
          line('البنك / المحفظة', 'Bank / wallet', transaction.payoutBankChannel),
          line('رقم الحساب', 'Account', transaction.payoutAccount?.trim() || phone),
        )
      : null,
  ]
    .filter((entry): entry is string => Boolean(entry))
    .join('\n\n');
}

/**
 * An exchange the customer paid, in part or whole, by a transfer into the
 * office's account: told to the transfers group as coming in — the bank, the
 * sum, who sent it — so it is checked as arrived, never read as one to send.
 */
function intakeCopy(transaction: ShareRow, locale: Locale, unit: string): string {
  const ar = locale === 'ar';
  const who = transaction.customer
    ? ar
      ? transaction.customer.fullNameAr
      : transaction.customer.fullNameEn
    : transaction.counterpartyName;
  const phone = transaction.customer?.phone ?? transaction.counterpartyPhone ?? null;
  return [
    ar ? '📥 *وارد لحساب المكتب*' : '📥 *Into the office’s account*',
    transaction.intakeBankChannel,
    `${wholeAmount(transaction.intakeBrokerAmount)} ${unit}`,
    who,
    phone,
  ]
    .filter((line): line is string => Boolean(line?.trim()))
    .join('\n\n');
}

/** The kinds whose transfer alone also goes to the group the office keeps for transfers. */
const BANK_COPIED = ['EXCHANGE', 'ATM_EXCHANGE', 'WALLET_CASHOUT', 'WALLET_TOPUP', 'USDT_RECEIVE', 'REMITTANCE_IN', 'PAYPAL_IN'];

/** Between two transfers in one message: a line WhatsApp shows as a divider. */
const DIVIDER = '\n\n———\n\n';

/**
 * Every transfer still owed, as one message, oldest first.
 *
 * What the person who makes the transfers needs at the end of a run: each one
 * in the same four lines as a single share, so it can be read and ticked off
 * one block at a time. A teller gets their own; someone who sees everybody's
 * transactions gets the office's.
 *
 * Exchange and USDT are settled apart, so each screen asks for its own kind:
 * the machine's exchanges, or the USDT counter's deals. Without a kind, all.
 */
export type PendingKind = 'exchange' | 'usdt';

const KIND_TYPES: Record<PendingKind, string[]> = {
  // A wallet top-up is a transfer the machine promised, settled with the rest.
  exchange: [...MACHINE_TYPES],
  usdt: ['USDT_RECEIVE', 'USDT_SEND'],
};

export async function pendingTransfers(
  actor: Actor,
  locale: Locale,
  db: DbClient = prisma,
  kind?: PendingKind,
): Promise<{ count: number; text: string }> {
  const rows = await db.transaction.findMany({
    where: {
      ...(kind ? { type: { in: KIND_TYPES[kind] } } : {}),
      status: 'PENDING_TRANSFER',
      payoutBankAmount: { gt: 0n },
      reversalOfId: null,
      ...(actor.permissions.includes('exchange.transaction.viewAll')
        ? {}
        : { createdById: actor.id }),
      ...(actor.branchId ? { branchId: actor.branchId } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: 100,
    select: SHARE_SELECT,
  });

  if (rows.length === 0) return { count: 0, text: '' };

  const units = await unitsFor(
    rows.map((row) => row.toCurrency),
    locale,
    db,
  );

  return {
    count: rows.length,
    text: rows
      .map((row) => composeLines(row, locale, units.get(row.toCurrency)!).join('\n\n'))
      .join(DIVIDER),
  };
}

/** Where a share went, as far as this system can honestly tell. */
export const SHARE_CHANNELS = ['SYSTEM', 'WHATSAPP', 'COPY'] as const;
export type ShareChannel = (typeof SHARE_CHANNELS)[number];

/**
 * Records that a transaction left the building.
 *
 * Called after the act rather than before it, because what is worth recording
 * is the sending and not the composing — a teller who opens the menu and thinks
 * better of it has done nothing.
 *
 * It records the door, not the destination. Once the text is in the operating
 * system's share sheet or in WhatsApp, this system cannot see which chat it
 * landed in and must not pretend otherwise: `WHATSAPP` means WhatsApp was
 * opened with the message in it, and nothing more.
 */
export async function recordShare(
  id: string,
  channel: ShareChannel,
  actor: Actor,
  db: DbClient = prisma,
): Promise<void> {
  const transaction = await db.transaction.findUnique({
    where: { id },
    select: { id: true, reference: true },
  });
  if (!transaction) throw errors.notFound('Transaction', id);

  await audit.record(
    {
      action: 'SHARE',
      module: 'exchange',
      entityType: 'Transaction',
      entityId: transaction.id,
      summaryEn: `Shared ${transaction.reference} via ${channel.toLowerCase()}`,
      summaryAr: `مشاركة ${transaction.reference} عبر ${channel.toLowerCase()}`,
      actor,
      metadata: { channel },
    },
    db,
  );
}
