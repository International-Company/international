import 'server-only';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import * as settings from '@/modules/settings/settings.service';
import { formatFigure } from './report-command';
import { recordMessage } from './bot-store';
import { keepMedia } from './chat-images';
import { candidateNumbers } from './inbox-numbers';
import { privateNumberAddress, sendPrivateImage, snapshot } from './whatsapp.service';
import { usdtReceiptImage } from './usdt-receipt-image';
import { ltr } from './customer-transfer';

const log = createLogger('whatsapp:usdt-receipt');

const DEFAULT_CAPTION = '✅ تم استلام {coins} بنجاح\nالمبلغ المستحق لك: {total}\nشكراً لتعاملك معنا 🤝';

/** The office's own time, whatever the server's. */
const OFFICE_ZONE = 'Asia/Hebron';

/** 26/11/2026 · 14:20, in the office's time. */
function whenOf(date: Date): string {
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: OFFICE_ZONE, day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: OFFICE_ZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  return `${day} · ${clock}`;
}

/** The network the coins came on: the transfer the deal settled, or the one its counter request matched. */
async function networkOf(transactionId: string): Promise<string | null> {
  const chain = await prisma.chainTransaction.findFirst({
    where: { OR: [{ linkedTransactionId: transactionId }, { mergedTransactionId: transactionId }] },
    select: { network: true },
  });
  if (chain) return chain.network;
  const request = await prisma.usdtDepositRequest.findFirst({
    where: { transactionId },
    select: { matchedChainTransaction: { select: { network: true } } },
  });
  return request?.matchedChainTransaction?.network ?? null;
}

/**
 * USDT taken in from a customer with a file and a number: they are sent, from
 * the private number, a receipt — what arrived, what they get for it and how,
 * and when — with a line under it. It lands in their conversation in the
 * customers' WhatsApp, as anything the office sends there does.
 *
 * Never the price, the deal's reference or a balance: what came in and what
 * goes out, nothing the customer could mistake for a promise of more.
 * Returns whether it was sent; a customer with no WhatsApp is not an error.
 */
/**
 * The office's message under the receipt, its marks filled in. The amounts are
 * kept left to right inside the Arabic around them.
 */
export function receiptCaption(
  template: string,
  values: { coins: string; total: string; customer: string | null },
): string {
  return template
    .replaceAll('{coins}', ltr(values.coins))
    .replaceAll('{total}', ltr(values.total))
    .replaceAll('{customer}', values.customer ?? '')
    .trim();
}

export async function tellUsdtReceipt(
  transactionId: string,
  actor: { name: string },
  /** A passer-by, not on file: written to on the number on the deal only when the teller asked. */
  options: { walkIn?: boolean } = {},
): Promise<boolean> {
  if (!(await settings.getBoolean('whatsapp.enabled'))) return false;
  if (!(await settings.getBoolean('usdt.customerReceipt'))) return false;

  const deal = await prisma.transaction.findUnique({
    where: { id: transactionId },
    select: {
      type: true,
      status: true,
      createdAt: true,
      fromAmount: true,
      fromCurrency: true,
      toAmount: true,
      toCurrency: true,
      payoutCashAmount: true,
      payoutBankAmount: true,
      payoutBankChannel: true,
      payoutAccount: true,
      counterpartyName: true,
      counterpartyPhone: true,
      customer: { select: { fullNameAr: true, phone: true } },
    },
  });
  if (!deal || deal.type !== 'USDT_RECEIVE' || deal.status === 'REVERSED') return false;
  // A customer on file; a passer-by's number only when the teller asked for it.
  const phone = deal.customer
    ? deal.customer.phone?.trim()
    : options.walkIn
      ? deal.counterpartyPhone?.trim()
      : null;
  if (!phone) return false;

  // The private number down: said plainly, not taken for a customer without WhatsApp.
  if ((await snapshot('private')).status !== 'CONNECTED') {
    log.warn('The private number is not connected; a USDT receipt was not sent');
    const { alertManager } = await import('@/modules/bank/alerts.service');
    await alertManager({
      key: `usdt-receipt-down:${new Date().toISOString().slice(0, 13)}`,
      titleAr: 'لم يُرسل إيصال USDT — الرقم الخاص غير متصل',
      bodyAr: 'إيصالات استلام USDT للزبائن تُرسل من الرقم الخاص، وهو غير متصل الآن. افتح الإعدادات ← واتساب وأعد اتصاله.',
      link: '/manage/settings',
    }).catch(() => undefined);
    return false;
  }

  let jid: string | null = null;
  for (const digits of candidateNumbers(phone)) {
    jid = await privateNumberAddress(digits).catch(() => null);
    if (jid) break;
  }
  if (!jid) {
    log.info('A USDT customer has no WhatsApp on their number; no receipt sent');
    return false;
  }

  const office = (await settings.getString('company.name.ar').catch(() => '')).trim();
  const [template, title, footer] = await Promise.all([
    settings.getString('usdt.receiptCaption').catch(() => null),
    settings.getString('usdt.receiptTitle').catch(() => ''),
    settings.getString('usdt.receiptFooter').catch(() => undefined),
  ]);
  const customerName = deal.customer?.fullNameAr ?? deal.counterpartyName ?? null;
  const bank = deal.payoutBankAmount > 0n;
  const cash = deal.payoutCashAmount > 0n;
  const png = usdtReceiptImage({
    office,
    customer: customerName,
    coins: formatFigure(deal.fromAmount),
    token: deal.fromCurrency,
    network: await networkOf(transactionId),
    total: formatFigure(deal.toAmount),
    currency: deal.toCurrency,
    // Both named when both were used; one alone is the total already.
    cash: cash && bank ? formatFigure(deal.payoutCashAmount) : cash ? formatFigure(deal.toAmount) : null,
    bank: bank
      ? {
          amount: cash ? formatFigure(deal.payoutBankAmount) : formatFigure(deal.toAmount),
          channel: deal.payoutBankChannel,
          account: deal.payoutAccount,
        }
      : null,
    when: whenOf(deal.createdAt),
    title,
    footer,
  });

  // The office's words; never read, the usual ones. Empty is the image alone.
  const caption = receiptCaption(template ?? DEFAULT_CAPTION, {
    coins: `${formatFigure(deal.fromAmount)} ${deal.fromCurrency}`,
    total: `${formatFigure(deal.toAmount)} ${deal.toCurrency}`,
    customer: customerName,
  });

  const waId = await sendPrivateImage(jid, png, 'image/png', caption);
  const kept = await keepMedia({ bytes: png, mimeType: 'image/png' }, null).catch(() => null);
  await recordMessage(jid, jid, 'staff', caption, {
    authorName: actor.name,
    mediaId: kept?.id ?? null,
    mediaKind: kept ? 'image' : null,
    waId,
  }).catch((error) => log.warn('Could not keep the USDT receipt in the conversation', { error }));
  log.info('A customer was sent their USDT receipt');
  return true;
}
