import 'server-only';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import { isCustomerGroup } from '@/modules/customers/customer-groups.service';
import { noticePictures } from '@/modules/usdt/arrival-notice.service';
import { OFFICE_OWNER } from './accounts';
import { answer } from './teller-whatsapp.service';
import { usdtReceiptMessage } from './usdt-receipt';
import { formatFigure } from './report-command';
import { saleReceiptImage } from './usdt-sale-receipt-image';
import { whenOf } from './usdt-receipt-image';
import { amountInArabic, ltr } from './customer-transfer';
import { shortAddress, trackingLinkIfOn } from '@/modules/usdt/tracking.service';
import * as settings from '@/modules/settings/settings.service';

const log = createLogger('whatsapp:usdt-group-receipt');

const asData = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`;

/** The words under a receipt, with the deal's tracking link after them when the office has links on. */
async function withLink(caption: string, transactionId: string, origin?: string | null): Promise<string> {
  const link = await trackingLinkIfOn(transactionId, origin);
  return link ? [caption, `لمتابعة حالة الحركة:\n${link}`].filter(Boolean).join('\n\n') : caption;
}

/**
 * USDT taken in from a customer with their own group: the receipt they are sent
 * on the private number, and the notice of each transfer behind the deal, sent
 * from the company number to the group the teller chose — each an answer to the
 * photo the teller picked there, the transfer's notice most likely. Nothing else
 * is written or marked in the group. Returns whether they were sent.
 */
export async function sendUsdtToGroup(
  transactionId: string,
  target: { chatId: string; quoteId?: string | null },
  by: { id: string; name: string },
  /** Where the app is reached, for the tracking link under the receipt. */
  origin?: string | null,
): Promise<boolean> {
  const deal = await prisma.transaction.findUnique({
    where: { id: transactionId },
    select: { id: true, type: true, status: true, notes: true, createdAt: true, customerId: true },
  });
  if (!deal?.customerId || deal.type !== 'USDT_RECEIVE' || deal.status === 'REVERSED') return false;
  // Only a group linked to this very customer: never one the screen named for another.
  if (!(await isCustomerGroup(deal.customerId, target.chatId))) {
    log.warn('A USDT receipt was asked for a group not linked to its customer; not sent');
    return false;
  }
  const receipt = await usdtReceiptMessage(deal.id);
  if (!receipt) return false;
  const notices = await noticePictures(deal);

  const quote = target.quoteId ?? undefined;
  const caption = await withLink(receipt.caption, deal.id, origin);
  await answer(OFFICE_OWNER, target.chatId, caption, asData(receipt.png), quote, by);
  for (const png of notices) await answer(OFFICE_OWNER, target.chatId, '', asData(png), quote, by);
  log.info('A customer group was sent its USDT receipt', { notices: notices.length });
  return true;
}

/**
 * USDT sold to a customer with their own group: one receipt — the coins sent,
 * the address, and what was paid in each currency — sent from the company
 * number as an answer to the photo the teller picked. A sale paid in two
 * currencies is two deals and one receipt. Returns whether it was sent.
 */
export async function sendUsdtSaleToGroup(
  transactionIds: string[],
  target: { chatId: string; quoteId?: string | null },
  by: { id: string; name: string },
  origin?: string | null,
): Promise<boolean> {
  const deals = await prisma.transaction.findMany({
    where: { id: { in: transactionIds } },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      type: true,
      status: true,
      customerId: true,
      createdAt: true,
      fromAmount: true,
      fromCurrency: true,
      toAmount: true,
      intakeBrokerAmount: true,
      intakeCashAmount: true,
      intakeBankChannel: true,
      payoutAddress: true,
      counterpartyName: true,
      customer: { select: { fullNameAr: true } },
    },
  });
  const first = deals[0];
  if (!first?.customerId || deals.length !== transactionIds.length) return false;
  if (deals.some((deal) => deal.type !== 'USDT_SALE' || deal.status === 'REVERSED' || deal.customerId !== first.customerId)) return false;
  if (!(await isCustomerGroup(first.customerId, target.chatId))) {
    log.warn('A USDT sale receipt was asked for a group not linked to its customer; not sent');
    return false;
  }

  const coins = deals.reduce((sum, deal) => sum + deal.toAmount, 0n);
  const paid = deals.flatMap((deal) => {
    const rows: { amount: string; currency: string; channel: string | null }[] = [];
    if (deal.intakeBrokerAmount > 0n) {
      rows.push({ amount: formatFigure(deal.intakeBrokerAmount), currency: deal.fromCurrency, channel: deal.intakeBankChannel ?? 'تحويل' });
    }
    if (deal.intakeCashAmount > 0n || deal.intakeBrokerAmount === 0n) {
      rows.push({ amount: formatFigure(deal.intakeBrokerAmount > 0n ? deal.intakeCashAmount : deal.fromAmount), currency: deal.fromCurrency, channel: null });
    }
    return rows;
  });
  const office = (await settings.getString('company.name.ar').catch(() => '')).trim();
  const address = deals.map((deal) => deal.payoutAddress).find(Boolean) ?? null;
  const png = saleReceiptImage({
    office,
    customer: first.customer?.fullNameAr ?? first.counterpartyName ?? null,
    coins: formatFigure(coins),
    address: shortAddress(address),
    paid,
    when: whenOf(first.createdAt),
  });
  const total = deals.map((deal) => amountInArabic(formatFigure(deal.fromAmount), deal.fromCurrency)).join(' + ');
  const caption = await withLink(
    `✅ تم إرسال ${ltr(`${formatFigure(coins)} USDT`)} بنجاح\nالمبلغ المدفوع: ${total}\nشكراً لتعاملك معنا 🤝`,
    first.id,
    origin,
  );
  await answer(OFFICE_OWNER, target.chatId, caption, asData(png), target.quoteId ?? undefined, by);
  log.info('A customer group was sent its USDT sale receipt', { deals: deals.length });
  return true;
}
